import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveWorkerApiBase, fetchJsonWithTimeout } from './workerApi.js'
import { getRandomHitokotoFromApi } from '../data/quotes.js'

test('resolveWorkerApiBase prefers VITE_WORKER_API_URL and falls back to VITE_WS_URL root', () => {
  assert.equal(
    resolveWorkerApiBase({ VITE_WORKER_API_URL: 'https://import.study.mikumods.com/', VITE_WS_URL: 'wss://online.study.mikumods.com/ws' }),
    'https://import.study.mikumods.com'
  )
  assert.equal(
    resolveWorkerApiBase({ VITE_WS_URL: 'wss://online.study.mikumods.com/ws' }),
    'https://online.study.mikumods.com'
  )
  assert.equal(
    resolveWorkerApiBase({ VITE_WS_URL: 'ws://localhost:8787/ws/' }),
    'http://localhost:8787'
  )
  assert.equal(resolveWorkerApiBase({}), '')
})

test('fetchJsonWithTimeout works without AbortSignal.timeout and keeps timeout active while reading body', async () => {
  const savedTimeout = AbortSignal.timeout
  delete AbortSignal.timeout
  try {
    await assert.rejects(
      () => fetchJsonWithTimeout('https://worker.example/slow-body', {
        timeoutMs: 30,
        fetchImpl: async (_url, { signal }) => ({
          ok: true,
          status: 200,
          json: () => new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              const err = new Error('Aborted')
              err.name = 'AbortError'
              reject(err)
            })
          }),
        }),
      }),
      (err) => err.name === 'TimeoutError' || err.name === 'AbortError'
    )
  } finally {
    AbortSignal.timeout = savedTimeout
  }
})

test('older WebViews can load quotes and forward headers for report requests', async t => {
  const savedTimeout = AbortSignal.timeout
  t.after(() => { AbortSignal.timeout = savedTimeout })
  delete AbortSignal.timeout
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ hitokoto: 'test', from_who: 'author' }),
  }))
  assert.deepEqual(await getRandomHitokotoFromApi(), { text: 'test', source: 'author' })
  const headers = { Authorization: 'Bearer test' }
  await fetchJsonWithTimeout('https://worker.example/me/stats', { headers })
  const [quote, report] = fetch.mock.calls
  assert.equal(quote.arguments[1].headers, undefined)
  assert.deepEqual(report.arguments[1].headers, headers)
  assert.ok(report.arguments[1].signal instanceof AbortSignal)
})

test('fetchJsonWithTimeout forwards external AbortSignal cancellation immediately', async () => {
  const outer = new AbortController()
  const pending = fetchJsonWithTimeout('https://worker.example/cancel', {
    timeoutMs: 5000,
    signal: outer.signal,
    fetchImpl: (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('Cancelled')
        err.name = 'AbortError'
        reject(err)
      })
    }),
  })
  outer.abort()
  await assert.rejects(() => pending, (err) => err.name === 'AbortError')
})
