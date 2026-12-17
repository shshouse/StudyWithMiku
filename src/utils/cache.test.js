import assert from 'node:assert/strict'
import test from 'node:test'
import { getVideo, getAudio, clearCache, clearAllCache } from './cache.js'

const setup = t => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  t.after(() => previousDocument ? Object.defineProperty(globalThis, 'document', previousDocument) : delete globalThis.document)
  const elements = []
  globalThis.document = { createElement(tag) {
    const media = { tag, pause() { this.paused = true }, removeAttribute(name) { delete this[name] }, load() { this.released = true }, remove() { this.removed = true } }
    elements.push(media)
    return media
  } }
  t.after(clearAllCache)
  return elements
}

test('concurrent media requests share the same load and cached result', async t => {
  const elements = setup(t)
  const first = getVideo('/background.mp4')
  const second = getVideo('/background.mp4')
  assert.equal(first, second)
  assert.equal(elements.length, 1)
  elements[0].onloadeddata()
  assert.equal(await first, elements[0])
  assert.equal(await getVideo('/background.mp4'), elements[0])
  assert.equal(elements.length, 1)
})

test('failed media loads can retry and audio/video caches remain separate', async t => {
  const elements = setup(t)
  const failed = getAudio('/media')
  const error = new Error('load failed')
  elements[0].onerror(error)
  await assert.rejects(failed, error)
  const audio = getAudio('/media')
  const video = getVideo('/media')
  assert.equal(elements.length, 3)
  elements[1].onloadeddata()
  elements[2].onloadeddata()
  assert.notEqual(await audio, await video)
})

test('clearing cancels pending loads and releases cached media resources', async t => {
  const elements = setup(t)
  const pending = getVideo('/pending.mp4')
  const rejected = assert.rejects(pending, /cache cleared/)
  clearCache('videos')
  await rejected
  assert.equal(elements[0].onloadeddata, null)
  assert.equal(elements[0].src, undefined)
  assert.equal(elements[0].paused, true)
  assert.equal(elements[0].released, true)
  assert.equal(elements[0].removed, true)
  const retry = getVideo('/pending.mp4')
  elements[1].onloadeddata()
  await retry
})
