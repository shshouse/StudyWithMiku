import test from 'node:test'
import assert from 'node:assert/strict'
import { useGeoLocation } from './useGeoLocation.js'

const originalFetch = globalThis.fetch
const originalWarn = console.warn

const jsonResponse = (data) => ({ ok: true, json: async () => data })

const mockFetch = (handlers) => {
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    const handler = handlers[String(url)]
    if (!handler) throw new Error(`unexpected url: ${url}`)
    return handler()
  }
  return calls
}

test.beforeEach(() => {
  // Node 26 exposes sessionStorage too; don't let one case reuse another's cache.
  const values = new Map()
  globalThis.sessionStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  }
})

test.afterEach(() => {
  globalThis.fetch = originalFetch
  console.warn = originalWarn
})

test('ipip 返回国内省份时优先采用', async () => {
  const calls = mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['中国', '广东省', '佛山', '', ''] } }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '广东')
  assert.deepEqual(calls, ['https://myip.ipip.net/json'])
})

test('ipip 返回境外国家时直接采用', async () => {
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['印度', '马哈拉施特拉', '孟买', '', ''] } }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '印度')
})

test('ipip 失败时回退 ipwho 并映射国家码', async () => {
  console.warn = () => {}
  const calls = mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('timeout') },
    'https://ipwho.is/?lang=zh-CN': () => jsonResponse({ success: true, country_code: 'TR', region: 'Istanbul', country: '土耳其' }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '土耳其')
  assert.equal(calls.length, 2)
})

test('ipwho 回退时也能解析国内省份', async () => {
  console.warn = () => {}
  mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('blocked') },
    'https://ipwho.is/?lang=zh-CN': () => jsonResponse({ success: true, country_code: 'CN', region: '广东省', country: '中国' }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '广东')
})

test('两个接口都失败时返回空字符串', async () => {
  console.warn = () => {}
  mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('timeout') },
    'https://ipwho.is/?lang=zh-CN': () => jsonResponse({ success: false }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '')
})

test('并发的 detect 共用同一个请求', async () => {
  const calls = mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['中国', '浙江省', '杭州', '', ''] } }),
  })
  const { detect } = useGeoLocation()
  const [a, b] = await Promise.all([detect(), detect()])
  assert.equal(a, '浙江')
  assert.equal(b, '浙江')
  assert.equal(calls.length, 1)
})

test('ipip 返回表外地名时改走回退接口', async () => {
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['印度尼西亚', '雅加达', '', '', ''] } }),
    'https://ipwho.is/?lang=zh-CN': () => jsonResponse({ success: true, country_code: 'ID', region: 'Jakarta', country: '印度尼西亚' }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '印尼')
})
