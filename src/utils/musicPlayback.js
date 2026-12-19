import { resolveAudioUrl } from '../services/musicProviders.js'
import { fetchLyrics, getAudioDuration } from '../services/meting.js'

const fallbackState = new WeakMap()

export function getResolvedAudioUrl(audio) {
  return fallbackState.get(audio)?.assigned || audio.currentSrc || audio.src || ''
}

export function getResolvedSourceUrl(audio) {
  return fallbackState.get(audio)?.sourceUrl || ''
}

export function attachAudioFallback(audio, song, { shouldPlay, timeoutMs = 12000, startUrl, startSourceUrl, resolveAudio = resolveAudioUrl } = {}) {
  const urls = [...new Set((song.audioSources?.length ? song.audioSources : [song.url]).filter(Boolean))]
  let index = Math.max(0, urls.indexOf(startSourceUrl || startUrl))
  let directStart = startUrl && !urls.includes(startUrl) ? startUrl : ''
  let disposed = false
  let timer
  let attempt = 0
  let wanted = shouldPlay ? shouldPlay() : !audio.paused
  let assigned = ''
  const controller = new AbortController()
  const state = { assigned: '', sourceUrl: '' }
  fallbackState.set(audio, state)
  let expected = song.duration || 0
  const current = () => !disposed && audio.src === assigned && !!assigned
  const play = () => { wanted = true }
  const pause = () => { if (!audio.error) wanted = false }
  const resume = () => {
    if (shouldPlay ? shouldPlay() : wanted) audio.play()?.catch?.(() => {})
  }
  const fail = () => {
    clearTimeout(timer)
    dispose()
    audio.dispatchEvent(new Event('error'))
  }
  const onTimeout = () => {
    if (disposed) return
    if (audio.readyState < 1 && !advance()) fail()
  }
  const useSource = (resolved, sourceUrl) => {
    if (disposed) return
    if (!resolved) {
      if (!advance()) fail()
      return
    }
    audio.src = resolved
    assigned = audio.src
    state.assigned = assigned
    state.sourceUrl = sourceUrl
    clearTimeout(timer)
    timer = setTimeout(onTimeout, timeoutMs)
    resume()
  }
  const load = () => {
    clearTimeout(timer)
    const sourceUrl = urls[index]
    if (!sourceUrl) { fail(); return }
    const thisAttempt = ++attempt
    assigned = ''
    state.assigned = ''
    state.sourceUrl = sourceUrl
    const resolved = directStart || resolveAudio(sourceUrl, { signal: controller.signal })
    directStart = ''
    if (typeof resolved === 'string') { useSource(resolved, sourceUrl); return }
    timer = setTimeout(onTimeout, timeoutMs)
    resolved.then(value => {
      if (disposed || thisAttempt !== attempt) return
      useSource(value, sourceUrl)
    }).catch(() => {
      if (disposed || thisAttempt !== attempt) return
      if (!advance()) fail()
    })
  }
  const advance = () => {
    if (disposed) return false
    wanted = shouldPlay ? shouldPlay() : wanted
    if (index + 1 >= urls.length) { clearTimeout(timer); return false }
    index++
    load()
    return true
  }
  const metadata = () => {
    if (!current()) return
    clearTimeout(timer)
    // A successful HTTP response may still be a paid-track preview.
    if (expected && audio.duration > 0 && audio.duration < expected - 8 && audio.duration < expected * .85) {
      if (!advance()) {
        // Do not silently present a truncated file as a complete song.
        dispose()
        audio.pause()
        audio.dispatchEvent(new Event('error'))
      }
    }
  }
  const error = event => {
    if (!assigned || audio.src !== assigned) return
    if (advance()) event.stopImmediatePropagation()
  }
  const dispose = () => {
    disposed = true
    controller.abort()
    clearTimeout(timer)
    audio.removeEventListener('error', error, true)
    audio.removeEventListener('loadedmetadata', metadata)
    audio.removeEventListener('play', play)
    audio.removeEventListener('pause', pause)
    if (fallbackState.get(audio) === state) fallbackState.delete(audio)
  }
  audio.addEventListener('error', error, true)
  audio.addEventListener('loadedmetadata', metadata)
  audio.addEventListener('play', play)
  audio.addEventListener('pause', pause)
  if (urls.length) load()
  if (!expected && song.source && song.sourceId) {
    getAudioDuration(song.source, song.sourceId, { signal: controller.signal }).then(duration => {
      expected = duration
      if (ours() && audio.readyState >= 1) metadata()
    }).catch(() => {})
  }
  return dispose
}

// Install before crossfade so its saved setAudio callback retains this wrapper.
export function installMusicPlayback(player) {
  const originalSetAudio = player.setAudio
  const originalLrcSwitch = player.lrc?.switch
  const originalLrcAsync = player.lrc?.async
  const lyricBySong = new Map()
  let disposeAudio = () => {}
  let request
  let generation = 0
  let coverImage
  let live = true
  const setAudio = function (song) {
    disposeAudio()
    originalSetAudio.call(this, song)
    if (song.audioSources?.length) {
      const startUrl = song._mikuStartAudioUrl
      const startSourceUrl = song._mikuStartAudioSourceUrl
      delete song._mikuStartAudioUrl
      delete song._mikuStartAudioSourceUrl
      disposeAudio = attachAudioFallback(this.audio, song, { shouldPlay: () => !this.paused, startUrl, startSourceUrl })
    }
    const token = ++generation
    const urls = song.coverSources || []
    const tryCover = index => {
      if (index >= urls.length || !live || token !== generation || typeof Image === 'undefined') return
      const img = coverImage = new Image()
      img.onload = () => {
        if (!live || token !== generation) return
        this.template.pic.style.backgroundImage = `url(${JSON.stringify(urls[index])})`
      }
      img.onerror = () => tryCover(index + 1)
      img.src = urls[index]
    }
    tryCover(0)
  }
  player.setAudio = setAudio
  if (player.lrc) {
    player.lrc.async = false
    player.lrc.switch = function (index) {
      request?.abort()
      const song = player.list.audios[index]
      if (!song) return
      const key = `${song.source}:${song.sourceId}`
      if (song.sourceId && MUSIC_SOURCE(song.source)) {
        song.lrc = lyricBySong.get(key) || ''
        // Rebuild by song identity: insertion/reordering must not reuse another
        // track's index-based parsed cache or an unfinished old request.
        this.parsed[index] = undefined
        originalLrcSwitch.call(this, index)
        if (lyricBySong.has(key)) return
        const controller = request = new AbortController()
        fetchLyrics(song.source, song.sourceId, { signal: controller.signal }).then(text => {
          if (controller.signal.aborted || !live) return
          lyricBySong.set(key, text)
          const current = player.list.audios[player.list.index]
          if (player.list.index !== index || current?.source !== song.source || current?.sourceId !== song.sourceId) return
          song.lrc = text
          this.parsed[index] = undefined
          originalLrcSwitch.call(this, index)
          this.update()
        }).catch(() => {})
      } else {
        // Local inline lyrics stay inline. Legacy local LRC URLs still load.
        this.async = /^https?:|^\//.test(song.lrc || '')
        originalLrcSwitch.call(this, index)
        this.async = false
      }
    }
  }
  return () => {
    live = false
    generation++
    disposeAudio()
    request?.abort()
    if (coverImage) coverImage.onload = coverImage.onerror = null
    player.setAudio = originalSetAudio
    if (player.lrc) {
      player.lrc.switch = originalLrcSwitch
      player.lrc.async = originalLrcAsync
    }
  }
}
const MUSIC_SOURCE = source => source === 'netease' || source === 'tencent'
