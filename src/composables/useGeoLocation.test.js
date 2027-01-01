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
    'https://ipwho.is/': () => jsonResponse({ success: true, country_code: 'TR', region: 'Istanbul', country: 'Turkey' }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '土耳其')
  assert.equal(calls.length, 2)
})

test('ipwho 回退时也能解析国内省份并优先使用 region_code', async () => {
  console.warn = () => {}
  mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('blocked') },
    'https://ipwho.is/': () => jsonResponse({ success: true, country_code: 'CN', region_code: 'CN-NM', region: 'Nei Mongol', country: 'China' }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '内蒙古')
})

test('ipwho 对港澳台直接映射标准称谓，不返回下辖区市名', async () => {
  console.warn = () => {}
  for (const [country_code, region, expected] of [
    ['TW', '台北市', '中国台湾'],
    ['HK', '香港特别行政区', '中国香港'],
    ['HK', '中西区', '中国香港'],
    ['MO', '澳门特别行政区', '中国澳门'],
  ]) {
    sessionStorage.removeItem('study_geo')
    mockFetch({
      'https://myip.ipip.net/json': () => { throw new Error('timeout') },
      'https://ipwho.is/': () => jsonResponse({ success: true, country_code, region, country: region }),
    })
    const { detect } = useGeoLocation()
    assert.equal(await detect(), expected)
  }
})

test('ipwho 返回无法识别的国内中文地区名或未收录国家码时不泄露表外值', async () => {
  console.warn = () => {}
  mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('timeout') },
    'https://ipwho.is/': () => jsonResponse({ success: true, country_code: 'CN', region: '廣東省', country: 'China' }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '中国')

  sessionStorage.removeItem('study_geo')
  mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('timeout') },
    'https://ipwho.is/': () => jsonResponse({ success: true, country_code: 'XK', region: 'Pristina', country: 'Kosovo' }),
  })
  assert.equal(await detect(), '')
})

test('ipip 返回国内非省级网段、港澳台全称或内网标识时安全归一', async () => {
  console.warn = () => {}
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['中国', '骨干网', '', '', ''] } }),
    'https://ipwho.is/': () => jsonResponse({ success: false }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '中国')

  sessionStorage.removeItem('study_geo')
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['中国', '香港特别行政区', '', '', ''] } }),
  })
  assert.equal(await detect(), '中国香港')

  sessionStorage.removeItem('study_geo')
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['局域网', '局域网', '', '', ''] } }),
    'https://ipwho.is/': () => jsonResponse({ success: false }),
  })
  assert.equal(await detect(), '')
})

test('ipip 返回常见国名全称别名时直接命中标准名，未知地名走回退接口', async () => {
  const calls = mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['印度尼西亚', '雅加达', '', '', ''] } }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '印尼')
  assert.deepEqual(calls, ['https://myip.ipip.net/json'])

  sessionStorage.removeItem('study_geo')
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['未知海外名', '', '', '', ''] } }),
    'https://ipwho.is/': () => jsonResponse({ success: true, country_code: 'SA', region: 'Riyadh', country: 'Saudi Arabia' }),
  })
  assert.equal(await detect(), '沙特')
})

test('sessionStorage 中残留表外旧缓存时丢弃并重新检测', async () => {
  sessionStorage.setItem('study_geo', JSON.stringify({ v: '台北', ts: Date.now() }))
  mockFetch({
    'https://myip.ipip.net/json': () => jsonResponse({ ret: 'ok', data: { location: ['中国', '台湾', '台北', '', ''] } }),
  })
  const { detect } = useGeoLocation()
  assert.equal(await detect(), '中国台湾')
})

test('两个接口都失败时返回空字符串', async () => {
  console.warn = () => {}
  mockFetch({
    'https://myip.ipip.net/json': () => { throw new Error('timeout') },
    'https://ipwho.is/': () => jsonResponse({ success: false }),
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
