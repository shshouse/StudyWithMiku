import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchWithTimeout } from './fetchTimeout.js'

test('fetchWithTimeout forwards the request and resolves normally', async () => {
  let seen
  const expected = { ok: true }
  const result = await fetchWithTimeout('https://example.test/api', {
    headers: { Authorization: 'Bearer test' },
  }, 1000, async (url, init) => {
    seen = { url, init }
    return expected
  })

  assert.equal(result, expected)
  assert.equal(seen.url, 'https://example.test/api')
  assert.equal(seen.init.headers.Authorization, 'Bearer test')
  assert.ok(seen.init.signal instanceof AbortSignal)
})

test('fetchWithTimeout aborts a hanging request with TimeoutError', async () => {
  let signal
  const pending = fetchWithTimeout('https://example.test/slow', {}, 10, (url, init) => {
    signal = init.signal
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    })
  })

  await assert.rejects(pending, error => error?.name === 'TimeoutError')
  assert.equal(signal.aborted, true)
})

test('fetchWithTimeout forwards an external abort', async () => {
  const external = new AbortController()
  const pending = fetchWithTimeout('https://example.test/api', { signal: external.signal }, 1000, (url, init) => {
    return new Promise((resolve, reject) => {
      if (init.signal.aborted) {
        reject(init.signal.reason)
        return
      }
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    })
  })

  external.abort(new Error('cancelled'))
  await assert.rejects(pending, /cancelled/)
})

test('fetchWithTimeout works when AbortSignal.timeout is unavailable', async () => {
  const original = AbortSignal.timeout
  Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true })
  try {
    const result = await fetchWithTimeout('https://example.test/api', {}, 1000, async () => 'ok')
    assert.equal(result, 'ok')
  } finally {
    Object.defineProperty(AbortSignal, 'timeout', { value: original, configurable: true })
  }
})
