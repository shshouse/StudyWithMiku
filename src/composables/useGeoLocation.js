import { ref } from 'vue'
import { CN_REGIONS, CN_REGION_CODES, COUNTRIES, LOCATION_WHITELIST } from '../data/locations.js'

const CACHE_KEY = 'study_geo'
const CACHE_TTL = 30 * 60 * 1000
const location = ref('')

const normalizeCnRegion = (rn) => {
  const r = rn.trim()
  if (/[\u4e00-\u9fa5]/.test(r)) {
    const s = r
      .replace(/(壮族|回族|维吾尔)?自治区$/, '')
      .replace(/特别行政区$/, '')
      .replace(/省$|市$|自治区$|地区$/g, '')
    return (s || r)
  }
  if (CN_REGIONS[r]) return CN_REGIONS[r]
  const code = r.toUpperCase()
  if (CN_REGION_CODES[code]) return CN_REGION_CODES[code]
  const stripped = r.replace(/\s*(Sheng|Province|Autonomous Region|Prefecture|Municipality)$/i, '').trim()
  if (CN_REGIONS[stripped]) return CN_REGIONS[stripped]
  const upper = stripped.toUpperCase()
  if (CN_REGION_CODES[upper]) return CN_REGION_CODES[upper]
  return null
}

const resolveLocation = (countryCode, regionName, countryName) => {
  if (!countryCode) return null
  const cc = String(countryCode).toUpperCase()
  if (cc === 'HK' || cc === 'MO') {
    if (regionName) {
      const normalized = normalizeCnRegion(String(regionName))
      if (normalized) return normalized
    }
    return COUNTRIES[cc] || countryName || cc
  }
  if (cc === 'TW') {
    if (regionName) {
      const normalized = normalizeCnRegion(String(regionName))
      if (normalized) return normalized
    }
    return '中国台湾'
  }

  if (cc === 'CN') {
    if (regionName) {
      const normalized = normalizeCnRegion(String(regionName))
      if (normalized) return normalized
    }
    return '中国'
  }
  return COUNTRIES[cc] || countryName || countryCode || null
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
      // 不在共享表里的写法继续走回退接口，由国家码统一映射，避免被 worker 判为非法位置
      if (country !== '中国') return LOCATION_WHITELIST.has(country) ? country : null
      if (['香港', '澳门', '台湾'].includes(region)) return `中国${region}`
      return region ? resolveLocation('CN', region, country) : '中国'
    },
  },
  {
    name: 'ipwho',
    resolve: async () => {
      const d = await fetchJson('https://ipwho.is/?lang=zh-CN')
      if (!d?.success) return null
      return resolveLocation(d.country_code, d.region, d.country)
    },
  },
]

const detectLocation = async () => {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY)
    if (raw) {
      const c = JSON.parse(raw)
      if (Date.now() - c.ts < CACHE_TTL) {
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
      if (result && result !== '中国') {
        location.value = result
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ v: result, ts: Date.now() })) } catch {}
        return result
      }
      if (result === '中国' && !fallback) fallback = '中国'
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
