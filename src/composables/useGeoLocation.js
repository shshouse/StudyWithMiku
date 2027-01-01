import { ref } from 'vue'
import { CN_PROVINCES, CN_REGIONS, CN_REGION_CODES, COUNTRIES, COUNTRY_ALIASES, LOCATION_WHITELIST } from '../data/locations.js'

const CACHE_KEY = 'study_geo'
const CACHE_TTL = 30 * 60 * 1000
const NON_GEO_LABELS = new Set(['局域网', '共享地址', '保留地址', '本机地址'])
const location = ref('')

const lookupCnCode = (raw) => {
  if (!raw) return null
  const code = String(raw).trim().toUpperCase().replace(/^CN-/, '')
  return CN_REGION_CODES[code] || null
}

const normalizeCnRegion = (rn, regionCode = '') => {
  const byCode = lookupCnCode(regionCode)
  if (byCode) return byCode
  if (!rn) return null
  const r = String(rn).trim()
  if (!r) return null
  if (/[\u4e00-\u9fa5]/.test(r)) {
    const s = r
      .replace(/(壮族|回族|维吾尔)?自治区$/, '')
      .replace(/特别行政区$/, '')
      .replace(/省$|市$|自治区$|地区$/g, '')
    if (s === '香港' || s === '澳门' || s === '台湾') return `中国${s}`
    return CN_PROVINCES.has(s) ? s : null
  }
  if (CN_REGIONS[r]) return CN_REGIONS[r]
  const codeMatch = lookupCnCode(r)
  if (codeMatch) return codeMatch
  const stripped = r.replace(/\s*(Sheng|Province|Autonomous Region|Prefecture|Municipality|Zizhiqu|Shi|SAR)$/i, '').trim()
  if (CN_REGIONS[stripped]) return CN_REGIONS[stripped]
  return lookupCnCode(stripped)
}

const resolveLocation = (countryCode, regionName, regionCode = '') => {
  if (!countryCode) return null
  const cc = String(countryCode).toUpperCase()
  if (cc === 'HK' || cc === 'MO' || cc === 'TW') return COUNTRIES[cc]
  if (cc === 'CN') return normalizeCnRegion(regionName, regionCode) || '中国'
  return COUNTRIES[cc] || null
}

const GEO_TIMEOUT_MS = 4000

// 境外网络访问 ipip 经常超时或限流，必须设超时，否则一次挂起会让整页定位一直为空
const fetchJson = async (url) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GEO_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    return res.ok ? await res.json() : null
  } finally {
    clearTimeout(timer)
  }
}

const API_LIST = [
  {
    name: 'ipip',
    resolve: async () => {
      const d = await fetchJson('https://myip.ipip.net/json')
      if (d?.ret !== 'ok' || !Array.isArray(d.data?.location)) return null
      const [country, region] = d.data.location
      if (!country || NON_GEO_LABELS.has(country)) return null
      if (country !== '中国') {
        const mapped = COUNTRY_ALIASES[country] || country
        // 不在共享表里的写法继续走回退接口，由国家码统一映射，避免被 worker 判为非法位置
        return LOCATION_WHITELIST.has(mapped) ? mapped : null
      }
      return normalizeCnRegion(region) || '中国'
    },
  },
  {
    name: 'ipwho',
    resolve: async () => {
      // 不传 lang=zh-CN：GeoNames 中文译名对港澳台和少数民族地区不统一，直接使用 ISO 码与英文名映射
      const d = await fetchJson('https://ipwho.is/')
      if (!d?.success) return null
      return resolveLocation(d.country_code, d.region, d.region_code)
    },
  },
]

const detectLocation = async () => {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (raw) {
      const c = JSON.parse(raw)
      if (Date.now() - c.ts < CACHE_TTL && LOCATION_WHITELIST.has(c.v)) {
        location.value = c.v
        return c.v
      }
      sessionStorage.removeItem(CACHE_KEY)
    }
  } catch {}

  let fallback = ''
  for (const api of API_LIST) {
    try {
      const result = await api.resolve()
      if (!result || !LOCATION_WHITELIST.has(result)) continue
      if (result !== '中国') {
        location.value = result
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ v: result, ts: Date.now() })) } catch {}
        return result
      }
      if (!fallback) fallback = '中国'
    } catch (error) {
      console.warn('地理位置解析失败', api.name, error)
    }
  }

  if (fallback) {
    location.value = fallback
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ v: fallback, ts: Date.now() })) } catch {}
    return fallback
  }
  return ''
}

let pendingDetect = null

export function useGeoLocation() {
  const detect = () => {
    if (!pendingDetect) {
      pendingDetect = detectLocation().finally(() => { pendingDetect = null })
    }
    return pendingDetect
  }

  return { location, detect }
}
