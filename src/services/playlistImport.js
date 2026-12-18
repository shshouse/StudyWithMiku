import { PLAYLIST_NAME_API, DEFAULT_BITRATE, defuseHtml, fetchSongById } from './meting.js'

export const IMPORT_PLATFORMS = ['spotify', 'bilibili']

export const isImportPlatform = (platform) => IMPORT_PLATFORMS.includes(platform)

const MATCH_CACHE_PREFIX = 'import_match_'
const MATCH_CACHE_VERSION = 4
const SONGS_CACHE_PREFIX = 'import_songs_'
const REQUEST_TIMEOUT_MS = 10000
const MATCH_CONCURRENCY = 4
const MAX_BILI_TRACKS = 300
const MAX_BILI_PAGES = 15
const MAX_SAMPLE_PROBES = 3

const matchCacheKey = (platform, id) => `${MATCH_CACHE_PREFIX}${platform}_${id}`
const songsCacheKey = (platform, id, bitrate = DEFAULT_BITRATE) => `${SONGS_CACHE_PREFIX}${platform}_${id}_${bitrate}`

export const getCachedImport = (platform, id) => {
  try {
    const raw = localStorage.getItem(matchCacheKey(platform, id))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.v !== MATCH_CACHE_VERSION || !Array.isArray(parsed.items)) return null
    return parsed
  } catch {
    return null
  }
}

export const saveCachedImport = (platform, id, { name, items }) => {
  try {
    localStorage.setItem(
      matchCacheKey(platform, id),
      JSON.stringify({ v: MATCH_CACHE_VERSION, ts: Date.now(), name: String(name || ''), items })
    )
  } catch (err) {
    console.warn('Failed to cache imported playlist:', err)
  }
}

export const clearCachedImport = (platform, id) => {
  try {
    localStorage.removeItem(matchCacheKey(platform, id))
  } catch {
    // ignore
  }
  try {
    const prefix = `${SONGS_CACHE_PREFIX}${platform}_${id}`
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i)
      if (k && k.startsWith(prefix)) {
        sessionStorage.removeItem(k)
      }
    }
  } catch {
    // ignore
  }
}

const getSessionSongs = (platform, id, bitrate = DEFAULT_BITRATE) => {
  try {
    const raw = sessionStorage.getItem(songsCacheKey(platform, id, bitrate))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null
  } catch {
    return null
  }
}

const saveSessionSongs = (platform, id, songs, bitrate = DEFAULT_BITRATE) => {
  try {
    sessionStorage.setItem(songsCacheKey(platform, id, bitrate), JSON.stringify(songs))
  } catch (err) {
    console.warn('Failed to cache session songs:', err)
  }
}

const runWithConcurrency = async (items, limit, worker) => {
  const results = new Array(items.length)
  let nextIndex = 0
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const current = nextIndex++
      results[current] = await worker(items[current], current)
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker())
  await Promise.all(workers)
  return results
}

const fetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

export const readTracks = async (platform, id, onProgress) => {
  if (!PLAYLIST_NAME_API) {
    return { name: '', tracks: [], error: 'api_unconfigured' }
  }

  if (platform === 'spotify') {
    const url = `${PLAYLIST_NAME_API}/import/spotify?id=${encodeURIComponent(id)}`
    const data = await fetchJson(url)
    if (data?.error || !Array.isArray(data?.tracks)) {
      return { name: '', tracks: [], error: data?.error || 'parse_failed' }
    }
    return { name: String(data.name || ''), tracks: data.tracks, error: '' }
  }

  if (platform === 'bilibili') {
    const tracks = []
    let name = ''
    let hasMore = true
    let pn = 1

    while (hasMore && pn <= MAX_BILI_PAGES && tracks.length < MAX_BILI_TRACKS) {
      const url = `${PLAYLIST_NAME_API}/import/bilibili?id=${encodeURIComponent(id)}&pn=${pn}`
      const data = await fetchJson(url)
      if (data?.error) {
        if (pn === 1) {
          return { name: '', tracks: [], error: data.error }
        }
        break
      }
      if (!name && data?.name) name = String(data.name)
      const pageTracks = Array.isArray(data?.tracks) ? data.tracks : []
      for (const t of pageTracks) {
        if (tracks.length >= MAX_BILI_TRACKS) break
        tracks.push(t)
      }
      hasMore = Boolean(data?.hasMore) && pageTracks.length > 0
      pn++
      onProgress?.(0, Math.min(Number(data?.total) || tracks.length, MAX_BILI_TRACKS))
    }

    return { name, tracks, error: '' }
  }

  return { name: '', tracks: [], error: 'unsupported_platform' }
}

export const matchTracks = async (tracks, onProgress) => {
  const total = tracks.length
  let done = 0
  onProgress?.(0, total)

  return runWithConcurrency(tracks, MATCH_CONCURRENCY, async (track) => {
    const q = String(track.query || track.title || '').trim()
    const artist = String(track.artistHint ?? track.artist ?? '').trim()
    const duration = Number(track.durationMs) || 0
    const bvid = String(track.bvid || '').trim()

    let match = null
    if ((q || bvid) && PLAYLIST_NAME_API) {
      try {
        const params = new URLSearchParams()
        if (q) params.set('q', q)
        if (artist) params.set('artist', artist)
        if (duration > 0) params.set('duration', String(duration))
        if (bvid) params.set('bvid', bvid)
        const data = await fetchJson(`${PLAYLIST_NAME_API}/match/netease?${params.toString()}`)
        match = data?.match || null
      } catch (err) {
        console.warn('Netease match failed:', q, err)
      }
    }

    done++
    onProgress?.(done, total)

    return {
      title: String(track.title || q),
      artist,
      neteaseId: match?.id ? String(match.id) : null,
      cover: match?.cover ? String(match.cover) : '',
      matchedName: match?.name ? String(match.name) : '',
      matchedArtist: match?.artist ? String(match.artist) : '',
    }
  })
}

const formatCoverUrl = (cover, fallback = '') => {
  if (!cover) return fallback
  const httpsUrl = String(cover).replace(/^http:\/\//i, 'https://')
  return httpsUrl.includes('?') ? httpsUrl : `${httpsUrl}?param=300y300`
}

const canTemplateUrl = (url, sampleId) => {
  if (typeof url !== 'string' || !url) return false
  return url.includes('type=url') && url.includes(`id=${sampleId}`) && !url.includes('auth=')
}

const replaceIdParam = (url, sampleId, targetId) => {
  return url.replace(`id=${sampleId}`, `id=${targetId}`)
}

export const buildSongs = async (platform, id, items, { bitrate = DEFAULT_BITRATE } = {}) => {
  const cachedSongs = getSessionSongs(platform, id, bitrate)
  if (cachedSongs) return cachedSongs

  const matchedItems = items.filter(item => item && item.neteaseId)
  if (matchedItems.length === 0) return []

  let sample = null
  let sampleIndex = -1
  const probeLimit = Math.min(matchedItems.length, MAX_SAMPLE_PROBES)
  for (let i = 0; i < probeLimit; i++) {
    const fetched = await fetchSongById('netease', matchedItems[i].neteaseId, bitrate)
    if (fetched && fetched.url) {
      sample = fetched
      sampleIndex = i
      break
    }
  }
  if (!sample) return []

  const sampleId = matchedItems[sampleIndex].neteaseId
  let songs = []

  if (canTemplateUrl(sample.url, sampleId)) {
    const templateLrc = typeof sample.lrc === 'string' && /^https?:\/\//i.test(sample.lrc) && sample.lrc.includes(`id=${sampleId}`)
      ? sample.lrc
      : ''

    songs = matchedItems.map((item) => {
      const targetId = item.neteaseId
      return {
        name: defuseHtml(item.matchedName || item.title),
        artist: defuseHtml(item.matchedArtist || item.artist || ''),
        url: replaceIdParam(sample.url, sampleId, targetId),
        cover: formatCoverUrl(item.cover, sample.cover || ''),
        lrc: templateLrc ? replaceIdParam(templateLrc, sampleId, targetId) : '',
      }
    })
  } else {
    const resolved = await runWithConcurrency(matchedItems, MATCH_CONCURRENCY, async (item, idx) => {
      if (idx === sampleIndex) return sample
      return fetchSongById('netease', item.neteaseId, bitrate)
    })
    songs = resolved.filter(Boolean)
  }

  if (songs.length > 0) {
    saveSessionSongs(platform, id, songs, bitrate)
  }
  return songs
}

export const loadImportedPlaylist = async (platform, id, { refresh = false, bitrate = DEFAULT_BITRATE, onProgress } = {}) => {
  if (refresh) {
    clearCachedImport(platform, id)
  }

  let cached = refresh ? null : getCachedImport(platform, id)
  if (!cached) {
    const { name, tracks, error } = await readTracks(platform, id, onProgress)
    if (error || tracks.length === 0) {
      return { name: defuseHtml(name), songs: [], matched: 0, total: tracks.length, error: error || 'empty' }
    }
    const items = await matchTracks(tracks, onProgress)
    cached = { name, items }
    saveCachedImport(platform, id, cached)
  }

  const matchedCount = cached.items.filter(item => item && item.neteaseId).length
  const songs = matchedCount > 0 ? await buildSongs(platform, id, cached.items, { bitrate }) : []
  const error = matchedCount > 0 && songs.length === 0 ? 'meting_unavailable' : ''

  return {
    name: defuseHtml(cached.name || ''),
    songs,
    matched: matchedCount,
    total: cached.items.length,
    error,
  }
}
