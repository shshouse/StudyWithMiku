// Ordered per capability, based on live probes. Never inherit the audio/lyric
// endpoint from a search or playlist response. Keep platform IDs scoped.
export const MUSIC_PROVIDERS = Object.freeze({
  search: Object.freeze({ netease: ['yezau', 'hk0', 'motues'], tencent: ['qijieya', 'hk0'], kugou: [] }),
  playlist: Object.freeze({ netease: ['qijieya', 'yezau', 'moeyao', 'injahow', 'motues'], tencent: ['qijieya', 'moeyao', 'injahow'] }),
  // Audio order is deliberate: full-length sources first, preview-prone Meting
  // mirrors last. hk0/motues/byfuns return JSON/text and are resolved lazily by
  // resolveAudioUrl before audio.src is assigned.
  audio: Object.freeze({
    netease: ['qijieya', 'hk0', 'motues', 'byfuns', 'moeyao', 'injahow'],
    tencent: ['qijieya', 'hk0', 'motues', 'moeyao', 'injahow'],
  }),
  lyric: Object.freeze({ netease: ['paugram', 'yezau', 'qijieya', 'hk0', 'motues', 'injahow'], tencent: ['qijieya', 'hk0', 'motues', 'injahow'] }),
  cover: Object.freeze({ netease: ['direct', 'qijieya', 'injahow'], tencent: ['direct', 'qijieya', 'injahow'] }),
  detail: Object.freeze({ netease: ['yezau'] }),
})

export const METING_BASES = Object.freeze({
  qijieya: 'https://api.qijieya.cn/meting/',
  moeyao: 'https://api.moeyao.cn/meting/',
  injahow: 'https://api.injahow.cn/meting/',
})
export const YEZAU_BASE = 'https://music.api.yezau.com'
export const HK0_BASE = 'https://api.hk0.cc'
export const MOTUES_BASE = 'https://open.motues.top/music'
export const BYFUNS_BASE = 'https://api.byfuns.top/1/'

const highQuality = bitrate => String(bitrate) === '2000'
const hk0Level = bitrate => highQuality(bitrate) ? 'lossless' : 'exhigh'
const motuesBr = bitrate => highQuality(bitrate) ? '2000' : '320'
const byfunsLevel = bitrate => highQuality(bitrate) ? 'hires' : 'exhigh'

export function providerUrl(provider, capability, source, id, bitrate = '320') {
  if (provider === 'paugram') {
    if (capability !== 'lyric' || source !== 'netease') throw new Error('Unsupported provider capability')
    const url = new URL('https://api.paugram.com/netease/')
    url.searchParams.set('id', id)
    return url.href
  }
  if (provider === 'yezau') {
    const routes = { search: ['search', 'keywords'], playlist: ['playlist/detail', 'id'], lyric: ['lyric', 'id'], detail: ['song/detail', 'ids'] }
    const [route, key] = routes[capability] || []
    if (!route || source !== 'netease') throw new Error('Unsupported provider capability')
    const url = new URL(`${YEZAU_BASE}/${route}`)
    url.searchParams.set(key, id)
    if (capability === 'search') url.searchParams.set('limit', '20')
    return url.href
  }
  if (provider === 'hk0') {
    const base = source === 'netease' ? `${HK0_BASE}/api/wyysvip` : source === 'tencent' ? `${HK0_BASE}/api/music` : ''
    if (!base) throw new Error('Unsupported provider capability')
    const url = new URL(base)
    if (capability === 'search') {
      url.search = source === 'netease'
        ? new URLSearchParams({ type: 'search', s: String(id), limit: '20' })
        : new URLSearchParams({ type: 'search', platform: 'qq', keyword: String(id), limit: '20' })
    } else if (capability === 'audio') {
      url.search = source === 'netease'
        ? new URLSearchParams({ type: 'url', ids: String(id), level: hk0Level(bitrate) })
        : new URLSearchParams({ type: 'url', platform: 'qq', id: String(id), quality: hk0Level(bitrate) })
    } else if (capability === 'lyric') {
      url.search = source === 'netease'
        ? new URLSearchParams({ type: 'lyric', ids: String(id) })
        : new URLSearchParams({ type: 'lyric', platform: 'qq', id: String(id) })
    } else {
      throw new Error('Unsupported provider capability')
    }
    return url.href
  }
  if (provider === 'motues') {
    const type = { search: 'search', playlist: 'playlist', audio: 'url', lyric: 'lyric' }[capability]
    if (!type || (source !== 'netease' && source !== 'tencent')) throw new Error('Unsupported provider capability')
    const url = new URL(MOTUES_BASE)
    url.search = new URLSearchParams({ server: source, type, id: String(id) })
    if (capability === 'audio') url.searchParams.set('br', motuesBr(bitrate))
    return url.href
  }
  if (provider === 'byfuns') {
    if (capability !== 'audio' || source !== 'netease') throw new Error('Unsupported provider capability')
    const url = new URL(BYFUNS_BASE)
    url.search = new URLSearchParams({ id: String(id), level: byfunsLevel(bitrate) })
    return url.href
  }
  const base = METING_BASES[provider]
  if (!base) throw new Error('Unknown music provider')
  const url = new URL(base)
  const type = { search: 'search', playlist: 'playlist', audio: 'url', lyric: 'lrc', cover: 'pic' }[capability]
  if (!type) throw new Error('Unsupported provider capability')
  url.search = new URLSearchParams({ server: source, type, id: String(id) })
  if (capability === 'audio') url.searchParams.set('br', String(bitrate))
  if (capability === 'search') url.searchParams.set('limit', '20')
  return url.href
}

const text = value => typeof value === 'string' ? value.trim() : ''
function firstId(...values) {
  for (const value of values) {
    const id = Number.isInteger(value) && value > 0 ? String(value) : text(value)
    if (/^[a-z0-9][\w-]*$/i.test(id) && !/^(?:0+|null|undefined|NaN)$/i.test(id)) return id
  }
  return ''
}

const matchesSource = (value, source) => !value || value === source || (value === 'qq' && source === 'tencent')
function parseLink(value) {
  if (!text(value)) return null
  try {
    const url = new URL(value, 'https://localhost')
    return /^https?:$/.test(url.protocol) ? url : null
  } catch { return null }
}

// Legacy Meting rows may only carry IDs in links. Neither the host nor an
// arbitrary CDN query parameter should become part of the playback chain.
function linkedId(url, source, type) {
  const params = url?.searchParams
  if (params?.get('type') !== type || !matchesSource(params.get('server') || params.get('platform'), source)) return ''
  return firstId(params.get('id'))
}

function coverUrls(source, picture, picId) {
  const url = parseLink(picture)
  const type = url?.searchParams.get('type')
  const direct = url && /^(?:https?:)?\/\//i.test(picture) && !['pic', 'url', 'lyric', 'lrc'].includes(type)
    ? url.href.replace(/^http:/, 'https:') : ''
  const id = linkedId(url, source, 'pic') || firstId(picture, picId)
  return (MUSIC_PROVIDERS.cover[source] || []).flatMap(provider => {
    if (provider === 'direct') return direct ? [direct] : []
    return id ? [providerUrl(provider, 'cover', source, id)] : []
  })
}

export function mediaUrls(capability, source, id, bitrate) {
  if (!id) return []
  if (capability === 'cover') return coverUrls(source, id)
  return (MUSIC_PROVIDERS[capability]?.[source] || []).map(provider => providerUrl(provider, capability, source, id, bitrate))
}

export function inferIdentity(song, source) {
  if (!song || !matchesSource(song.source || song.server, source)) return { source, sourceId: '' }
  const mid = source === 'tencent' && firstId(song.mid, song.songmid, song.songMid, song.song_mid)
  const sourceId = firstId(song.sourceId, mid, song.id, song.song_id, song.songId, song.url_id)
    || linkedId(parseLink(song.url || song.music_url || song.musicUrl), source, 'url')
  return { source, sourceId }
}

export const safeText = value => String(value ?? '').replace(/</g, '＜').replace(/>/g, '＞').replace(/"/g, '＂')

const AUDIO_RESOLVER_HOSTS = new Set(['api.hk0.cc', 'open.motues.top', 'api.byfuns.top'])

// Legacy providers redirect straight to audio (or already are audio URLs), so
// they stay synchronous. Only the JSON/text APIs need one extra round trip.
export function resolveAudioUrl(url, { fetchImpl = (...args) => fetch(...args), signal, timeoutMs = 6500 } = {}) {
  let parsed
  try { parsed = new URL(url) } catch { return url }
  if (!AUDIO_RESOLVER_HOSTS.has(parsed.hostname)) return url
  return (async () => {
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError')
    signal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs)
    try {
      const response = await fetchImpl(url, { signal: controller.signal })
      if (!response.ok) throw new Error(`Music audio HTTP ${response.status}`)
      const body = await response.text()
      let target = ''
      if (parsed.hostname === 'api.byfuns.top') {
        target = body.trim()
      } else {
        const data = JSON.parse(body)
        if (parsed.hostname === 'api.hk0.cc') {
          const payload = data?.data || {}
          if (payload.isPreview) return ''
          target = payload.url || payload.playUrl || ''
        } else {
          target = data?.url || ''
        }
      }
      if (!/^https?:\/\//i.test(target)) return ''
      // The site is HTTPS; the returned music CDNs were verified over TLS too.
      return target.replace(/^http:\/\//i, 'https://')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  })()
}

export function normalizeSong(song, source, bitrate = '320') {
  const name = text(song?.name) || text(song?.title)
  if (!name) return null
  const identity = inferIdentity(song, source)
  if (!identity.sourceId) return null
  const audioSources = mediaUrls('audio', source, identity.sourceId, bitrate)
  if (!audioSources.length) return null
  const picture = song.cover || song.pic || song.picUrl || song.album?.picUrl || song.al?.picUrl || ''
  const albumPic = source === 'tencent'
    ? firstId(song.album?.mid, song.albummid, song.albumMid, song.album_mid)
    : firstId(song.album?.picId_str, song.al?.pic_str, song.album?.picId, song.al?.pic)
  const coverSources = coverUrls(source, picture, firstId(albumPic, song.picId, song.pic_id))
  const artists = song.artist || song.author || song.singer || song.artists || song.ar || []
  const artist = (Array.isArray(artists) ? artists : [artists])
    .map(item => text(item?.name) || text(item)).filter(Boolean).join(' / ')
  const rawDuration = song.dt || song.duration
  const seconds = typeof rawDuration === 'number' ? rawDuration : Number(text(rawDuration))
  const duration = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  return {
    name: safeText(name), artist: safeText(artist), ...identity,
    duration: duration > 10000 ? duration / 1000 : duration,
    url: audioSources[0] || '', audioSources,
    // Lyrics are resolved lazily by musicPlayback; APlayer inline LRC mode avoids
    // treating provider JSON or deprecated PHP warnings as timed lyrics.
    lrc: '', cover: coverSources[0] || '', coverSources,
  }
}

const timestamp = /^\s*(?:\[\d{1,3}:[0-5]\d(?:\.\d+)?\]\s*)+/
export function cleanLyrics(value) {
  return text(value).split(/\r\n?|\n/)
    .filter(line => timestamp.test(line) || /^\s*\[(?:ar|ti|al|by|offset):[^\]]*\]/i.test(line))
    .map(line => line.replace(/<[^>]*>/g, '')).join('\n')
}

function parseResponse(body) {
  const data = JSON.parse(body)
  const validCode = data?.code === undefined || [0, 200, '0', '200'].includes(data.code)
  if (!data || !validCode || data.success === false || data.error) throw new Error('Invalid music response')
  return data
}

function normalizeRows(rows, source, bitrate, limit = Infinity) {
  if (!Array.isArray(rows)) return null
  const songs = []
  for (const row of rows) {
    const song = normalizeSong(row, source, bitrate)
    if (song) songs.push(song)
    if (songs.length === limit) break
  }
  return songs.length ? songs : null
}

const abortReason = signal => signal.reason || new DOMException('Aborted', 'AbortError')
function checkAbort(signal) {
  if (signal?.aborted) throw abortReason(signal)
}

export function createMusicClient({ fetchImpl = (...args) => fetch(...args), timeoutMs = 6500 } = {}) {
  const lyricCache = new Map()
  const durationCache = new Map()
  async function request(url, signal) {
    checkAbort(signal)
    const controller = new AbortController()
    const abort = () => controller.abort(abortReason(signal))
    signal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs)
    // Some WebViews don't reject a pending body read when fetch is aborted.
    const cancelled = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(abortReason(controller.signal)), { once: true })
    })
    const readBody = async () => {
      const response = await fetchImpl(url, { signal: controller.signal })
      checkAbort(controller.signal)
      if (!response.ok) throw new Error(`Music HTTP ${response.status}`)
      return response.text()
    }
    try {
      return await Promise.race([readBody(), cancelled])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }
  async function chain(capability, source, id, parse, signal) {
    const providers = MUSIC_PROVIDERS[capability]?.[source] || []
    let lastError = new Error(`没有可用的${source}音乐接口`)
    for (const provider of providers) {
      try {
        const body = await request(providerUrl(provider, capability, source, id), signal)
        checkAbort(signal)
        const result = parse(body, provider)
        if (result !== null && result !== undefined) return result
        throw new Error(`Invalid ${capability} response`)
      } catch (error) {
        checkAbort(signal)
        lastError = error
      }
    }
    throw lastError
  }
  async function searchSongs(keyword, bitrate, signal, source = 'netease') {
    return chain('search', source, keyword.trim(), (body, provider) => {
      const data = parseResponse(body)
      const rows = provider === 'yezau' ? data.result?.songs : provider === 'hk0' ? data.data?.list : data
      // Only an explicitly empty search is a success; all-invalid rows retry.
      if (Array.isArray(rows) && !rows.length) return []
      if (provider === 'yezau' && rows === undefined && data.result?.songCount === 0) return []
      return normalizeRows(rows, source, bitrate, 20)
    }, signal)
  }
  async function fetchPlaylist(source, id, bitrate, signal) {
    return chain('playlist', source, id, (body, provider) => {
      const data = parseResponse(body)
      const rows = provider === 'yezau' ? data.playlist?.tracks : data
      return normalizeRows(rows, source, bitrate)
    }, signal)
  }
  async function fetchLyrics(source, id, { signal } = {}) {
    checkAbort(signal)
    const key = `${source}:${id}`
    if (lyricCache.has(key)) return lyricCache.get(key)
    const lyrics = await chain('lyric', source, id, (body, provider) => {
      const parsed = ['yezau', 'paugram', 'hk0', 'motues'].includes(provider) ? parseResponse(body) : null
      const data = provider === 'hk0' ? parsed.data : parsed
      const main = parsed ? data?.lyric || data?.lrc : body
      const translated = data?.sub_lyric || data?.tlyric || data?.trans
      const cleaned = cleanLyrics(main?.lyric ?? main)
      if (!cleaned.split('\n').some(line => timestamp.test(line) && line.replace(timestamp, '').trim())) return null
      return [cleaned, cleanLyrics(translated?.lyric ?? translated)].filter(Boolean).join('\n')
    }, signal)
    checkAbort(signal)
    lyricCache.set(key, lyrics)
    return lyrics
  }
  async function getAudioDuration(source, id, { signal } = {}) {
    const key = `${source}:${id}`
    if (durationCache.has(key)) return durationCache.get(key)
    try {
      const value = await chain('detail', source, id, body => {
        const song = JSON.parse(body).songs?.[0]
        return Number(song?.dt) > 0 ? song.dt / 1000 : null
      }, signal)
      durationCache.set(key, value)
      return value
    } catch (error) {
      if (signal?.aborted) throw error
      return 0
    }
  }
  async function fetchPlaylistName(source, id, { signal } = {}) {
    if (source !== 'netease') return ''
    try {
      const data = JSON.parse(await request(providerUrl('yezau', 'playlist', source, id), signal))
      return typeof data.playlist?.name === 'string' ? data.playlist.name.trim() : ''
    } catch (error) {
      if (signal?.aborted) throw error
      return ''
    }
  }
  return { searchSongs, fetchPlaylist, fetchLyrics, getAudioDuration, fetchPlaylistName }
}
