import test from 'node:test'
import assert from 'node:assert/strict'
import { reactive } from 'vue'
import { attachAudioFallback, getResolvedAudioUrl, getResolvedSourceUrl, installMusicPlayback } from './musicPlayback.js'

class Media extends EventTarget {
  writes = []
  set src(value) { this.writes.push(value) }
  get src() { return this.writes.at(-1) || '' }
  paused = true
  duration = 288
  readyState = 0
  plays = 0
  play() { this.paused = false; this.plays++; this.dispatchEvent(new Event('play')); return Promise.resolve() }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')) }
}
const song = { url: 'https://a/song', audioSources: ['https://a/song', 'https://b/song', 'https://c/song'], duration: 288 }
const jsonUrl = 'https://resolver.test/fictional'
const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
const makePlayer = () => ({
  audio: new Media(), paused: true, template: { pic: { style: {} } },
  list: { audios: [], index: 0 },
  handlers: {},
  on(name, handler) { this.handlers[name] = handler },
  setAudio(track) {
    this.audio.src = track.url
    if (!this.paused) this.audio.play()
  },
})

test('audio providers fail over sequentially and expose exhaustion only once', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const media = new Media()
  const dispose = attachAudioFallback(media, song)
  let errors = 0
  media.addEventListener('error', () => errors++)
  const failure = () => media.dispatchEvent(new Event('error'))
  assert.equal(media.src, song.audioSources[0])
  failure(); assert.equal(media.src, song.audioSources[1])
  failure(); assert.equal(media.src, song.audioSources[2])
  assert.equal(errors, 0)
  failure(); assert.equal(media.src, song.audioSources[2])
  failure()
  t.mock.timers.tick(15000)
  assert.equal(errors, 1)
  dispose()
  failure()
  assert.equal(errors, 2, 'dispose removes the capture listener')
})

test('crossfade can hand off the resolved fallback and keep the same source', () => {
  const shadow = new Media()
  const dispose = attachAudioFallback(shadow, song)
  shadow.dispatchEvent(new Event('error'))
  const resolved = getResolvedAudioUrl(shadow)
  assert.equal(resolved, song.audioSources[1])
  dispose()
  const main = new Media()
  const disposeMain = attachAudioFallback(main, song, { startUrl: resolved })
  assert.equal(main.src, song.audioSources[1])
  disposeMain()
})

test('preview audio is rejected even though the HTTP request succeeded', () => {
  const media = new Media()
  const dispose = attachAudioFallback(media, song)
  media.duration = 45
  media.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(media.src, song.audioSources[1])
  media.duration = 288.5
  media.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(media.src, song.audioSources[1])
  dispose()
})

test('cleanup and external song switches stop stale retries', () => {
  const media = new Media()
  const dispose = attachAudioFallback(media, song)
  media.src = 'https://other/song'
  media.dispatchEvent(new Event('error'))
  assert.equal(media.src, 'https://other/song')
  dispose()
  media.src = song.url
  media.dispatchEvent(new Event('error'))
  assert.equal(media.src, song.url)
})

test('initial load timeout advances provider, but metadata cancels timeout', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const media = new Media()
  const dispose = attachAudioFallback(media, song, { timeoutMs: 8 })
  t.mock.timers.tick(8)
  assert.equal(media.src, song.audioSources[1])
  media.readyState = 1
  media.dispatchEvent(new Event('loadedmetadata'))
  t.mock.timers.tick(8)
  assert.equal(media.src, song.audioSources[1])
  dispose()
})

test('source retry preserves active playback and leaves paused playback paused', () => {
  const playing = new Media()
  const dispose = attachAudioFallback(playing, song, { shouldPlay: () => true })
  playing.dispatchEvent(new Event('error'))
  assert.equal(playing.plays, 2)
  dispose()
  const paused = new Media()
  const end = attachAudioFallback(paused, song)
  paused.dispatchEvent(new Event('error'))
  assert.equal(paused.plays, 0)
  end()
})

test('install preserves legacy local media and restores hooks on cleanup', () => {
  const player = makePlayer()
  const modes = []
  const lrcSwitch = function (index) { modes.push(this.async); assert.equal(this.parsed[index], undefined) }
  player.lrc = { async: true, parsed: ['old lyrics'], switch: lrcSwitch }
  const { setAudio } = player
  const cleanup = installMusicPlayback(player)
  for (const lrc of ['/local.lrc', 'lyrics/test.lrc', '[00:01.00]fiction', '']) {
    const local = { url: '/local.mp3', lrc }
    player.list.audios[0] = local
    player.setAudio(local)
    player.lrc.switch(0)
  }
  assert.equal(player.audio.src, '/local.mp3')
  assert.deepEqual(modes, [true, true, false, false])
  cleanup()
  assert.equal(player.setAudio, setAudio)
  assert.equal(player.lrc.switch, lrcSwitch)
  assert.equal(player.lrc.async, true)
})

test('JSON audio sources resolve before audio.src is assigned', async () => {
  const media = new Media()
  const source = jsonUrl
  const jsonSong = { url: source, audioSources: [source], duration: 288 }
  const dispose = attachAudioFallback(media, jsonSong, { resolveAudio: () => Promise.resolve('https://cdn/full.mp3') })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(media.src, 'https://cdn/full.mp3')
  assert.equal(getResolvedAudioUrl(media), 'https://cdn/full.mp3')
  assert.equal(getResolvedSourceUrl(media), source)
  dispose()
})

test('empty JSON resolution advances to the next provider', async () => {
  const media = new Media()
  const jsonSong = { url: jsonUrl, audioSources: [jsonUrl, 'https://b/song'], duration: 288 }
  let calls = 0
  const dispose = attachAudioFallback(media, jsonSong, {
    resolveAudio: () => Promise.resolve(++calls === 1 ? '' : 'https://cdn/full.mp3'),
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(media.src, 'https://cdn/full.mp3')
  dispose()
})

test('crossfade keeps the provider index when handing off a resolved URL', async () => {
  const shadow = new Media()
  const jsonSong = { ...song, audioSources: ['https://a/song', jsonUrl, 'https://c/song'] }
  const disposeShadow = attachAudioFallback(shadow, jsonSong, {
    startSourceUrl: jsonSong.audioSources[1],
    resolveAudio: () => Promise.resolve('https://cdn/full.mp3'),
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  const resolved = getResolvedAudioUrl(shadow)
  const source = getResolvedSourceUrl(shadow)
  assert.equal(resolved, 'https://cdn/full.mp3')
  assert.equal(source, jsonSong.audioSources[1])
  disposeShadow()

  const main = new Media()
  const disposeMain = attachAudioFallback(main, jsonSong, { startUrl: resolved, startSourceUrl: source })
  assert.equal(main.src, 'https://cdn/full.mp3')
  main.dispatchEvent(new Event('error'))
  assert.equal(main.src, 'https://c/song')
  disposeMain()
})

test('late duration evicts a preview before waiting for the next source', async () => {
  const media = new Media()
  media.removeAttribute = name => { assert.equal(name, 'src'); media.src = '' }
  media.load = () => { media.paused = true }
  const pending = deferred()
  const track = { ...song, duration: 0, source: 'netease', sourceId: 'mock', audioSources: [song.url, jsonUrl] }
  const dispose = attachAudioFallback(media, track, {
    getDuration: async () => 288,
    resolveAudio: url => url === jsonUrl ? pending.promise : url,
    shouldPlay: () => true,
  })
  let errors = 0
  media.addEventListener('error', () => errors++)
  media.duration = 45
  media.readyState = 1
  media.dispatchEvent(new Event('loadedmetadata'))
  await Promise.resolve()
  assert.equal(media.paused, true)
  assert.equal(media.src, '')
  assert.equal(getResolvedAudioUrl(media), '')
  assert.equal(getResolvedSourceUrl(media), jsonUrl)
  media.dispatchEvent(new Event('error'))
  assert.equal(errors, 0)
  pending.resolve('https://cdn.test/short')
  await pending.promise
  assert.equal(media.plays, 2)
  media.dispatchEvent(new Event('loadedmetadata'))
  media.dispatchEvent(new Event('error'))
  assert.equal(errors, 1)
  assert.equal(media.paused, true)
  assert.equal(media.src, '')
  dispose()
})

test('stalled resolution ignores old readyState, aborts, and cannot overwrite the next source', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const media = new Media()
  media.readyState = 4
  const pending = deferred()
  const attempts = []
  const dispose = attachAudioFallback(media, song, {
    timeoutMs: 20,
    resolveAudio(url, { signal }) {
      attempts.push(signal)
      return url === song.url ? pending.promise : url
    },
  })
  t.mock.timers.tick(20)
  assert.equal(attempts[0].aborted, true)
  assert.equal(attempts[1].aborted, false)
  pending.resolve('https://stale.test/song')
  await pending.promise
  assert.equal(media.src, song.audioSources[1])
  media.currentSrc = song.url
  media.dispatchEvent(new Event('error'))
  assert.equal(attempts.length, 2)
  media.src = '/external.mp3'
  t.mock.timers.tick(20)
  assert.equal(media.src, '/external.mp3')
  dispose()
  assert.equal(attempts[1].aborted, true)
})

test('a browser autoplay restriction pauses the UI without consuming another provider', async () => {
  const player = makePlayer()
  player.paused = false
  player.setUIPaused = () => { player.paused = true }
  player.audio.play = () => Promise.reject(new DOMException('gesture required', 'NotAllowedError'))
  const cleanup = installMusicPlayback(player)
  try {
    player.setAudio(song)
    await Promise.resolve()
    assert.equal(player.paused, true)
    assert.deepEqual(player.audio.writes, [song.url])
  } finally { cleanup() }
})

test('a rejected play promise leaves failover to the media error event, not a second retry', async () => {
  const player = makePlayer()
  player.paused = false
  let seeks = 0
  player.seek = time => { assert.equal(time, 0); seeks++ }
  player.audio.play = () => Promise.reject(new DOMException('invalid media', 'NotSupportedError'))
  const cleanup = installMusicPlayback(player)
  try {
    player.setAudio(song)
    await Promise.resolve()
    player.audio.dispatchEvent(new Event('error'))
    await Promise.resolve()
    assert.deepEqual(player.audio.writes, song.audioSources.slice(0, 2))
    assert.equal(seeks, 1)
  } finally { cleanup() }
})

test('APlayer sets and plays the first usable URL exactly once, including a crossfade handoff', async () => {
  const player = makePlayer()
  player.paused = false
  const pending = deferred()
  const cleanup = installMusicPlayback(reactive(player), {
    resolveAudio: url => url === jsonUrl ? pending.promise : url,
  })
  const initial = { ...song, url: jsonUrl, audioSources: [jsonUrl] }
  player.setAudio(initial)
  assert.deepEqual(player.audio.writes, [])
  pending.resolve('https://cdn.test/first')
  await pending.promise
  assert.equal(initial.url, jsonUrl)
  const handoff = { ...song, _mikuStartAudioUrl: 'https://cdn.test/second', _mikuStartAudioSourceUrl: song.audioSources[1] }
  player.setAudio(handoff)
  assert.deepEqual(player.audio.writes, ['https://cdn.test/first', 'https://cdn.test/second'])
  assert.equal(player.audio.plays, 2)
  assert.equal(handoff._mikuStartAudioUrl, undefined)
  player.audio.dispatchEvent(new Event('error'))
  assert.equal(player.audio.src, song.audioSources[2])
  cleanup()
})

test('listswitch and clear cancel pending work without aborting the new lyrics during a delayed fade', async () => {
  const player = makePlayer()
  const track = { ...song, duration: 0, source: 'netease', sourceId: 'one' }
  const next = { ...track, sourceId: 'two' }
  player.list.audios = [track, next]
  player.lrc = { parsed: [], switch() {}, update() {} }
  const late = deferred()
  const signals = []
  const pending = (...args) => { signals.push(args.at(-1).signal); return late.promise }
  const lyrics = deferred()
  let lyricSignal
  const cleanup = installMusicPlayback(reactive(player), {
    resolveAudio: pending, getDuration: pending,
    loadLyrics(source, id, options) {
      if (id === 'one') return pending(options)
      lyricSignal = options.signal
      return lyrics.promise
    },
  })
  player.setAudio(track)
  player.lrc.switch(0)
  player.handlers.listswitch({ index: 0 })
  assert.equal(signals.some(signal => signal.aborted), false)
  player.handlers.listswitch({ index: 1 })
  assert.equal(signals.length, 3)
  assert.ok(signals.every(signal => signal.aborted))
  player.list.index = 1
  player.lrc.switch(1)
  player.setAudio(next)
  assert.equal(lyricSignal.aborted, false)
  lyrics.resolve('[00:01.00]new')
  await lyrics.promise
  assert.equal(next.lrc, '[00:01.00]new')
  player.handlers.listclear()
  assert.ok(signals.every(signal => signal.aborted))
  late.resolve('https://stale.test/track')
  await late.promise
  assert.equal(track.lrc, '')
  assert.equal(player.audio.src, '')
  cleanup()
})

test('cover retries are bounded; timed-out, switched and disposed callbacks cannot replace the picture', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const images = []
  const updates = []
  const player = makePlayer()
  const cleanup = installMusicPlayback(player, {
    ImageClass: class { constructor() { images.push(this) } },
    coverTimeoutMs: 10,
    onCoverChange: track => updates.push(track.cover),
  })
  const track = { url: '/local.mp3', cover: '/a', coverSources: ['/a', '/a', '/b', '/c'] }
  player.setAudio(track)
  images[0].onerror()
  const late = images[1].onload
  t.mock.timers.tick(10)
  assert.deepEqual(images.map(image => image.src), ['/a', '/b', '/c'])
  images[2].onload()
  late()
  assert.equal(track.cover, '/c')
  assert.deepEqual(updates, ['/c'])
  player.setAudio({ url: '/unavailable', coverSources: ['/missing'] })
  t.mock.timers.tick(100)
  assert.equal(images[3].onload, null)
  player.setAudio({ url: '/next', coverSources: ['/d'] })
  const switched = images[4].onload
  player.setAudio({ url: '/final', coverSources: ['/e'] })
  switched()
  const disposed = images[5].onload
  cleanup()
  disposed()
  t.mock.timers.tick(100)
  assert.equal(images.length, 6)
  assert.equal(player.template.pic.style.backgroundImage, 'url("/c")')
  assert.deepEqual(updates, ['/c'])
})
