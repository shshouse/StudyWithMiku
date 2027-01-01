import { toRaw } from 'vue'
import { resolveAudioUrl } from '../services/musicProviders.js'
import { fetchLyrics, getAudioDuration } from '../services/meting.js'

const fallbackState = new WeakMap()

export function getResolvedAudioUrl(audio) {
  return fallbackState.get(toRaw(audio))?.assigned ?? (audio.currentSrc || audio.src || '')
}

export function getResolvedSourceUrl(audio) {
  return fallbackState.get(toRaw(audio))?.sourceUrl || ''
}

const capture = { capture: true }

export function attachAudioFallback(audio, song, {
  shouldPlay, timeoutMs = 12000, startUrl, startSourceUrl, resolveAudio = resolveAudioUrl,
  getDuration = getAudioDuration, onInitialSource, onPlayBlocked,
} = {}) {
  audio = toRaw(audio)
  fallbackState.get(audio)?.dispose()
  const urls = [...new Set((song.audioSources?.length ? song.audioSources : [song.url]).filter(Boolean))]
  let index = Math.max(0, urls.indexOf(startSourceUrl || startUrl))
  const state = { assigned: '', sourceUrl: '', dispose }
  const track = new AbortController()
  let attempt
  let timer
  let terminalError
  let ownedSrc = audio.src
  let hasMetadata = false
  let expected = song.duration || 0
  let wanted = shouldPlay ? shouldPlay() : !audio.paused
  const ours = () => fallbackState.get(audio) === state && audio.src === ownedSrc
  const current = () => state.assigned && (!audio.currentSrc || audio.currentSrc === state.assigned)
  const play = () => { wanted = true }
  const pause = event => {
    if (!ours()) return
    if (!state.assigned || audio.error) event.stopImmediatePropagation()
    else wanted = false
  }
  const cancel = () => {
    clearTimeout(timer)
    attempt?.abort()
  }
  // Do not leave a preview (or the previous song) playable while resolving JSON.
  const unload = () => {
    if (!audio.src && !audio.currentSrc) return
    if (audio.removeAttribute && audio.load) {
      audio.removeAttribute('src')
      audio.load()
    } else {
      audio.pause()
      audio.src = ''
    }
    ownedSrc = audio.src
  }
  function load(nativeError) {
    cancel()
    state.assigned = ''
    hasMetadata = false
    state.sourceUrl = urls[index++] || ''
    if (!state.sourceUrl) {
      track.abort()
      // Let APlayer's existing error guard see exactly one terminal event.
      if (!nativeError) {
        unload()
        terminalError = new Event('error')
        audio.dispatchEvent(terminalError)
        terminalError = null
      }
      return
    }
    attempt = new AbortController()
    const { signal } = attempt
    const retry = () => { if (!signal.aborted && ours()) load() }
    const assign = url => {
      if (signal.aborted || !ours()) return
      if (!url) return retry()
      audio.src = url
      state.assigned = ownedSrc = audio.src
      onInitialSource?.()
      onInitialSource = null
      if (shouldPlay ? shouldPlay() : wanted) {
        // The media error event owns retries. A rejected play() must not race it.
        audio.play()?.catch?.(err => {
          if (!signal.aborted && ours() && err?.name === 'NotAllowedError') onPlayBlocked?.()
        })
      }
    }
    // One deadline covers resolution and loading, even if readyState is stale.
    timer = setTimeout(retry, timeoutMs)
    let resolved
    try { resolved = startUrl || resolveAudio(state.sourceUrl, { signal }) } catch { return retry() }
    startUrl = ''
    if (typeof resolved === 'string') return assign(resolved)
    unload()
    Promise.resolve(resolved).then(assign, retry)
  }
  const metadata = event => {
    if (!ours()) return
    if (!current()) return event?.stopImmediatePropagation()
    hasMetadata = true
    clearTimeout(timer)
    // A successful HTTP response may still be a paid-track preview.
    if (expected && audio.duration > 0 && audio.duration < expected - 8 && audio.duration < expected * .85) {
      event?.stopImmediatePropagation()
      load()
    }
  }
  const error = event => {
    if (!ours() || event === terminalError) return
    if (!current() || (event.isTrusted && !audio.error)) return event.stopImmediatePropagation()
    if (index < urls.length) event.stopImmediatePropagation()
    load(event)
  }
  function dispose() {
    cancel()
    track.abort()
    audio.removeEventListener('error', error, capture)
    audio.removeEventListener('loadedmetadata', metadata, capture)
    audio.removeEventListener('play', play)
    audio.removeEventListener('pause', pause, capture)
    if (fallbackState.get(audio) === state) fallbackState.delete(audio)
  }
  fallbackState.set(audio, state)
  audio.addEventListener('error', error, capture)
  audio.addEventListener('loadedmetadata', metadata, capture)
  audio.addEventListener('play', play)
  audio.addEventListener('pause', pause, capture)
  load()
  if (!track.signal.aborted && !expected && song.source && song.sourceId) {
    getDuration(song.source, song.sourceId, { signal: track.signal }).then(duration => {
      if (track.signal.aborted || !ours()) return
      expected = duration
      if (hasMetadata || audio.readyState >= 1) metadata()
    }).catch(() => {})
  }
  return dispose
}

function attachCoverFallback(player, song, ImageClass, timeoutMs, onCoverChange) {
  const urls = [...new Set(song.coverSources?.filter(Boolean))]
  let image
  let timer
  const clear = () => {
    clearTimeout(timer)
    if (!image) return
    image.onload = image.onerror = null
    if (!image.complete) image.removeAttribute?.('src')
    image = null
  }
  const next = () => {
    clear()
    const url = urls.shift()
    if (!url || !ImageClass) return
    const img = image = new ImageClass()
    img.onload = () => {
      if (image !== img) return
      clear()
      player.template.pic.style.backgroundImage = `url(${JSON.stringify(url)})`
      if (song.cover === url) return
      song.cover = url
      onCoverChange?.(song)
    }
    img.onerror = () => { if (image === img) next() }
    timer = setTimeout(img.onerror, timeoutMs)
    img.src = url
  }
  next()
  return clear
}

// Install before crossfade so its saved setAudio callback retains this wrapper.
export function installMusicPlayback(player, {
  ImageClass = globalThis.Image, coverTimeoutMs = 6000, onCoverChange, loadLyrics = fetchLyrics, ...audioOptions
} = {}) {
  const originalSetAudio = player.setAudio
  const originalLrcSwitch = player.lrc?.switch
  const originalLrcAsync = player.lrc?.async
  const lyricBySong = new Map()
  let disposeAudio
  let disposeCover
  let request
  let lyricSong
  let live = true
  const reset = () => {
    disposeAudio?.()
    disposeCover?.()
    disposeAudio = disposeCover = null
  }
  const cancel = () => {
    reset()
    request?.abort()
    request = lyricSong = null
  }
  // APlayer emits listswitch before changing the index. Crossfade may then
  // defer setAudio, but old requests must stop before the new UI is displayed.
  player.on?.('listswitch', ({ index } = {}) => {
    if (live && index !== player.list.index && player.list.audios[index]) cancel()
  })
  player.on?.('listclear', cancel)
  player.setAudio = function (song) {
    reset()
    if (toRaw(song) !== lyricSong) request?.abort()
    disposeCover = attachCoverFallback(this, song, ImageClass, coverTimeoutMs, onCoverChange)
    if (song.audioSources?.length) {
      const startUrl = song._mikuStartAudioUrl
      const startSourceUrl = song._mikuStartAudioSourceUrl
      delete song._mikuStartAudioUrl
      delete song._mikuStartAudioSourceUrl
      disposeAudio = attachAudioFallback(this.audio, song, {
        ...audioOptions, shouldPlay: () => !this.paused, startUrl, startSourceUrl,
        // APlayer 1.10.1's setAudio ignores the play() promise on a playing
        // switch. Manage ordinary provider URLs here; keep local playback native.
        onInitialSource: () => this.seek?.(0),
        onPlayBlocked: () => this.setUIPaused?.(),
      })
    } else {
      originalSetAudio.call(this, song)
    }
  }
  if (player.lrc) {
    player.lrc.async = false
    player.lrc.switch = function (index) {
      request?.abort()
      const song = player.list.audios[index]
      if (!song) return
      lyricSong = toRaw(song)
      if (this.parsed) this.parsed[index] = undefined
      const key = `${song.source}:${song.sourceId}`
      if (song.sourceId && MUSIC_SOURCE(song.source)) {
        song.lrc = lyricBySong.get(key) || ''
        // Rebuild by song identity: insertion/reordering must not reuse another
        // track's index-based parsed cache or an unfinished old request.
        originalLrcSwitch.call(this, index)
        if (lyricBySong.has(key)) return
        const controller = request = new AbortController()
        loadLyrics(song.source, song.sourceId, { signal: controller.signal }).then(text => {
          if (controller.signal.aborted || !live) return
          const current = player.list.audios[player.list.index]
          if (player.list.index !== index || toRaw(current) !== toRaw(song)) return
          lyricBySong.set(key, text)
          song.lrc = text
          this.parsed[index] = undefined
          originalLrcSwitch.call(this, index)
          this.update()
        }).catch(() => {})
      } else {
        // Local inline lyrics stay inline. Legacy local LRC URLs still load.
        this.async = /^(?:https?:|\.{0,2}\/)|^[^\[\n]+\.lrc(?:[?#]|$)/i.test(song.lrc || '')
        try { originalLrcSwitch.call(this, index) } finally { this.async = false }
      }
    }
  }
  return () => {
    live = false
    cancel()
    player.setAudio = originalSetAudio
    if (player.lrc) {
      player.lrc.switch = originalLrcSwitch
      player.lrc.async = originalLrcAsync
    }
  }
}
const MUSIC_SOURCE = source => source === 'netease' || source === 'tencent'
