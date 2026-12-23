import assert from 'node:assert/strict'
import test from 'node:test'
import { createRenderer, h } from 'vue'

const storage = () => {
  const values = new Map()
  return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
}
globalThis.localStorage = storage()
globalThis.sessionStorage = storage()
const { useStudyAuth } = await import('./useStudyAuth.js')
const renderer = createRenderer({ createElement: () => ({}), createText: () => ({}), createComment: () => ({}), insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {}, parentNode: () => null, nextSibling: () => null })

const replaceGlobal = (t, name, value) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
  t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name])
}

for (const outcome of ['offline', 'server failure', 'unauthorized', 'success', 'pending']) {
  test(`logout clears local identity immediately on ${outcome}`, async t => {
    const jwt = `header.${Buffer.from(JSON.stringify({ sub: 'u-1', username: 'Miku', exp: 4102444800 })).toString('base64url')}.signature`
    replaceGlobal(t, 'window', { location: { hash: `#study_token=${jwt}`, pathname: '/', search: '' } })
    replaceGlobal(t, 'history', { replaceState() {} })
    t.mock.method(console, 'error', () => {})
    let finishRequest
    let request
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      request = { url, options }
      if (outcome === 'offline') throw new TypeError('offline')
      if (outcome === 'pending') await new Promise(resolve => { finishRequest = resolve })
      return { ok: outcome === 'success' || outcome === 'pending', status: outcome === 'unauthorized' ? 401 : 500 }
    })
    let auth
    const app = renderer.createApp({ setup() { auth = useStudyAuth(); return () => h('div') } })
    app.mount({})
    t.after(() => app.unmount())
    assert.equal(auth.isLoggedIn.value, true)
    const result = auth.logout()
    assert.equal(auth.isLoggedIn.value, false)
    assert.equal(auth.username.value, '')
    assert.equal(auth.userId.value, '')
    assert.equal(localStorage.getItem('study_auth_token'), null)
    assert.equal(localStorage.getItem('study_auth_user'), null)
    assert.equal(localStorage.getItem('study_auth_user_id'), null)
    assert.equal(sessionStorage.getItem('study_auth_token_user_changed'), null)
    assert.equal(request.options.headers.Authorization, `Bearer ${jwt}`)
    finishRequest?.()
    assert.equal(await result, true)
  })
}

test('logout succeeds without AbortSignal.timeout and isTokenExpired rejects non-numeric exp', async t => {
  const savedTimeout = AbortSignal.timeout
  Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true, writable: true })
  t.after(() => Object.defineProperty(AbortSignal, 'timeout', { value: savedTimeout, configurable: true, writable: true }))
  const badJwt = `header.${Buffer.from(JSON.stringify({ sub: 'u-2', username: 'Rin' })).toString('base64url')}.signature`
  replaceGlobal(t, 'window', { location: { hash: `#study_token=${badJwt}`, pathname: '/', search: '' } })
  replaceGlobal(t, 'history', { replaceState() {} })
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200 }))
  let auth
  const app = renderer.createApp({ setup() { auth = useStudyAuth(); return () => h('div') } })
  app.mount({})
  t.after(() => app.unmount())
  assert.equal(auth.isTokenExpired(), true)
  assert.equal(await auth.logout(), true)
})
