// Ordered per capability, based on live probes. Never inherit the audio/lyric
// endpoint from a search or playlist response. Keep platform IDs scoped.
export const MUSIC_PROVIDERS = Object.freeze({
  search: Object.freeze({ netease: ['yezau'], tencent: ['qijieya'], kugou: [] }),
  playlist: Object.freeze({ netease: ['qijieya', 'yezau', 'moeyao', 'injahow'], tencent: ['qijieya', 'moeyao', 'injahow'] }),
  audio: Object.freeze({ netease: ['qijieya', 'moeyao', 'injahow'], tencent: ['qijieya', 'moeyao', 'injahow'] }),
  lyric: Object.freeze({ netease: ['yezau', 'qijieya', 'injahow'], tencent: ['qijieya', 'injahow'] }),
  cover: Object.freeze({ netease: ['direct', 'qijieya', 'injahow'], tencent: ['direct', 'qijieya', 'injahow'] }),
  detail: Object.freeze({ netease: ['yezau'] }),
})

export const METING_BASES = Object.freeze({
  qijieya: 'https://api.qijieya.cn/meting/',
  moeyao: 'https://api.moeyao.cn/meting/',
  injahow: 'https://api.injahow.cn/meting/',
})
export const YEZAU_BASE = 'https://music.api.yezau.com'

export function providerUrl(provider, capability, source, id, bitrate = '320') {
  if (provider === 'yezau') {
    const routes = { search: ['search', 'keywords'], playlist: ['playlist/detail', 'id'], lyric: ['lyric', 'id'], detail: ['song/detail', 'ids'] }
    const [route, key] = routes[capability] || []
    if (!route || source !== 'netease') throw new Error('Unsupported provider capability')
    const url = new URL(`${YEZAU_BASE}/${route}`)
    url.searchParams.set(key, id)
    if (capability === 'search') url.searchParams.set('limit', '20')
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

export const mediaUrls = (capability, source, id, bitrate) => id
  ? (MUSIC_PROVIDERS[capability]?.[source] || []).flatMap(provider => {
    if (provider === 'direct' && capability === 'cover') return /^https:\/\//.test(id) ? [id] : []
    return [providerUrl(provider, capability, source, id, bitrate)]
  })
  : []

export function inferIdentity(song, source) {
  let parsed
  try { parsed = new URL(song.url || song.music_url || song.musicUrl || '', 'https://localhost') } catch { /* plain metadata */ }
  return {
    source,
    sourceId: String(song.sourceId || (source === 'tencent' ? song.mid || song.songmid : '') || song.id || song.song_id || song.songId || parsed?.searchParams.get('id') || ''),
  }
}

export const safeText = value => String(value ?? '').replace(/</g, '＜').replace(/>/g, '＞').replace(/"/g, '＂')
const httpUrl = value => {
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) ? url.href.replace(/^http:/, 'https:') : ''
  } catch { return '' }
}

export function normalizeSong(song, source, bitrate = '320') {
  const identity = inferIdentity(song, source)
  if (!identity.sourceId || !(song.name || song.title)) return null
  const audioSources = mediaUrls('audio', source, identity.sourceId, bitrate)
  const picture = song.cover || song.pic || song.picUrl || song.album?.picUrl || song.al?.picUrl || ''
  let picId = String(song.album?.picId_str || song.album?.picId || song.al?.pic_str || song.al?.pic || song.picId || song.pic_id || '')
  let directCover = httpUrl(picture)
  try {
    const parsed = new URL(picture)
    if (parsed.searchParams.get('type') === 'pic') {
      picId = parsed.searchParams.get('id') || picId
      directCover = ''
    }
  } catch { /* absent cover */ }
  const coverSources = [...new Set((MUSIC_PROVIDERS.cover[source] || []).flatMap(provider => {
    if (provider === 'direct') return directCover ? [directCover] : []
    return picId ? [providerUrl(provider, 'cover', source, picId)] : []
  }))]
  const artists = song.artist || song.author || song.singer || song.artists || song.ar || []
  const artist = Array.isArray(artists) ? artists.map(item => item.name || item).join(' / ') : artists
  const duration = Number(song.dt || song.duration || 0)
  return {
    name: safeText(song.name || song.title), artist: safeText(artist), ...identity,
    duration: duration > 10000 ? duration / 1000 : duration,
    url: audioSources[0] || '', audioSources,
    // Lyrics are resolved lazily by musicPlayback; APlayer inline LRC mode avoids
    // treating provider JSON or deprecated PHP warnings as timed lyrics.
    lrc: '', cover: coverSources[0] || '', coverSources,
  }
}

export function cleanLyrics(text) {
  return String(text || '').split(/\r?\n/)
    .filter(line => /^\s*\[(?:\d{1,3}:\d{2}(?:\.\d+)?|(?:ar|ti|al|by|offset):)/i.test(line))
    .map(line => line.replace(/<[^>]*>/g, '')).join('\n')
}

export function createMusicClient({ fetchImpl = (...args) => fetch(...args), timeoutMs = 6500 } = {}) {
  const lyricCache = new Map()
  const durationCache = new Map()
  async function request(url, signal) {
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError')
    signal?.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs)
    try {
      const response = await fetchImpl(url, { signal: controller.signal })
      if (!response.ok) throw new Error(`Music HTTP ${response.status}`)
      // Keep timeout and cancellation active while reading the body too.
      const body = await response.text()
      if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError')
      return body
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
        const result = parse(await request(providerUrl(provider, capability, source, id), signal), provider)
        if (result !== null && result !== undefined) return result
        throw new Error(`Invalid ${capability} response`)
      } catch (error) {
        if (signal?.aborted) throw signal.reason || error
        lastError = error
      }
    }
    throw lastError
  }
  async function searchSongs(keyword, bitrate, signal, source = 'netease') {
    return chain('search', source, keyword.trim(), (body, provider) => {
      const data = JSON.parse(body)
      if (data.code !== undefined && ![0, 200].includes(data.code)) return null
      const rows = provider === 'yezau' ? data.result?.songs : data
      if (!Array.isArray(rows)) return null
      // An empty valid search is not a transport failure.
      return rows.slice(0, 20).map(song => normalizeSong(song, source, bitrate)).filter(Boolean)
    }, signal)
  }
  async function fetchPlaylist(source, id, bitrate, signal) {
    return chain('playlist', source, id, (body, provider) => {
      const data = JSON.parse(body)
      const rows = provider === 'yezau' ? data.playlist?.tracks : data
      if (!Array.isArray(rows) || !rows.length) return null
      const songs = rows.map(song => normalizeSong(song, source, bitrate)).filter(song => song?.url)
      return songs.length ? songs : null
    }, signal)
  }
  async function fetchLyrics(source, id, { signal } = {}) {
    const key = `${source}:${id}`
    if (lyricCache.has(key)) return lyricCache.get(key)
    const text = await chain('lyric', source, id, (body, provider) => {
      const data = provider === 'yezau' ? JSON.parse(body) : null
      const main = cleanLyrics(data ? data.lrc?.lyric : body)
      // Metadata-only/HTML/empty responses must fall through to the next API.
      if (!/\[\d{1,3}:\d{2}/.test(main)) return null
      return [main, cleanLyrics(data?.tlyric?.lyric)].filter(Boolean).join('\n')
    }, signal)
    lyricCache.set(key, text)
    return text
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
