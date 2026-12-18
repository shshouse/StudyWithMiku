import test from 'node:test'
import assert from 'node:assert/strict'
import { attachAudioFallback, getResolvedAudioUrl, installMusicPlayback } from './musicPlayback.js'

class Media extends EventTarget {
  src = ''
  paused = true
  duration = 288
  readyState = 0
  plays = 0
  play() { this.paused = false; this.plays++; this.dispatchEvent(new Event('play')); return Promise.resolve() }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')) }
}
const song = { url: 'https://a/song', audioSources: ['https://a/song', 'https://b/song', 'https://c/song'], duration: 288 }

test('audio providers fail over sequentially then expose exhaustion', () => {
  const media = new Media()
  const dispose = attachAudioFallback(media, song)
  const failure = () => media.dispatchEvent(new Event('error'))
  assert.equal(media.src, song.audioSources[0])
  failure(); assert.equal(media.src, song.audioSources[1])
  failure(); assert.equal(media.src, song.audioSources[2])
  failure(); assert.equal(media.src, song.audioSources[2])
  dispose()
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

test('initial load timeout advances provider, but metadata cancels timeout', async () => {
  const media = new Media()
  const dispose = attachAudioFallback(media, song, { timeoutMs: 8 })
  await new Promise(resolve => setTimeout(resolve, 12))
  assert.equal(media.src, song.audioSources[1])
  media.readyState = 1
  media.dispatchEvent(new Event('loadedmetadata'))
  await new Promise(resolve => setTimeout(resolve, 12))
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
  const media = new Media()
  const setAudio = function(song) { this.audio.src = song.url }
  const player = { audio: media, setAudio, template: { pic: { style: {} } } }
  const cleanup = installMusicPlayback(player)
  player.setAudio({ url: '/local.mp3', lrc: '/local.lrc' })
  assert.equal(media.src, '/local.mp3')
  cleanup()
  assert.equal(player.setAudio, setAudio)
})
