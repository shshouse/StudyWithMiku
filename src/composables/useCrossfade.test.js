import test from 'node:test'
import assert from 'node:assert/strict'

const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const savedDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
test.after(() => {
  savedStorage ? Object.defineProperty(globalThis, 'localStorage', savedStorage) : delete globalThis.localStorage
  savedDoc ? Object.defineProperty(globalThis, 'document', savedDoc) : delete globalThis.document
})
globalThis.localStorage = { getItem: () => null, setItem() {} }
const { useCrossfade } = await import('./useCrossfade.js')
globalThis.document = { visibilityState: 'visible' }

function player() {
  const listeners = new Map()
  const ap = {
    audio: { paused: false, volume: 0.7, duration: 300, currentTime: 20 },
    paused: false,
    options: {},
    events: { trigger(name) { for (const cb of listeners.get(name) || []) cb() } },
    on(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]) },
    volume() {}, setAudio() {},
    play() { this.audio.paused = this.paused = false; this.plays++; this.events.trigger('play'); return Promise.resolve() },
    pause() { this.audio.paused = this.paused = true; this.events.trigger('pause') },
    plays: 0,
  }
  return ap
}

test('timer-paused music resumes but an explicit pause during break wins', () => {
  const api = useCrossfade()
  const ap = player()
  api.setupCrossfade(ap)
  try {
    api.fadeMusicOut(ap, 2, { immediate: true })
    assert.equal(ap.audio.paused, true)
    api.fadeMusicIn(ap, null, 2, { immediate: true, resumeFromBreak: true })
    assert.equal(ap.plays, 1)
    api.fadeMusicOut(ap, 2, { immediate: true })
    ap.pause()
    api.fadeMusicIn(ap, null, 2, { immediate: true, resumeFromBreak: true })
    assert.equal(ap.plays, 1)
    assert.equal(ap.audio.paused, true)
    assert.equal(ap.audio.volume, 0.7)

    ap.play()
    api.fadeMusicOut(ap, 2, { immediate: true })
    assert.equal(ap.audio.volume, 0)
    ap.play()
    assert.equal(ap.audio.volume, 0.7)
  } finally { api.cleanup(ap) }
})
