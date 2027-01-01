import { DEFAULT_BITRATE, defuseHtml } from './meting.js'
import { normalizeSong } from './musicProviders.js'
import { WORKER_API_BASE, WorkerHttpError, fetchJsonWithTimeout } from '../utils/workerApi.js'

export const IMPORT_PLATFORMS = ['spotify', 'bilibili']

export const isImportPlatform = (platform) => IMPORT_PLATFORMS.includes(platform)

const MATCH_CACHE_PREFIX = 'import_match_'
const MATCH_CACHE_VERSION = 5
const MATCH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const PARTIAL_CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHED_IMPORTS = 15

const SONGS_CACHE_PREFIX = 'import_songs_'
const SIGNED_SONGS_TTL_MS = 10 * 60 * 1000

const REQUEST_TIMEOUT_MS = 10000
const MATCH_CONCURRENCY = 4
const MAX_BILI_TRACKS = 300
const MAX_BILI_PAGES = 15
const MAX_SAMPLE_PROBES = 3

const matchCacheKey = (platform, id) => `${MATCH_CACHE_PREFIX}${platform}_${id}`
const songsCacheKey = (platform, id, bitrate = DEFAULT_BITRATE) => `${SONGS_CACHE_PREFIX}${platform}_${id}_${bitrate}`

export const getCachedImport = (platform, id, { now = Date.now() } = {}) => {
  try {
    const key = matchCacheKey(platform, id)
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.v !== MATCH_CACHE_VERSION || !Array.isArray(parsed.items)) return null
    const ts = Number(parsed.ts) || 0
    const ttl = parsed.partial ? PARTIAL_CACHE_TTL_MS : MATCH_CACHE_TTL_MS
    if (!ts || now - ts > ttl) {
      localStorage.removeItem(key)
      return null
    }
    const hasMatch = parsed.items.some(item => item && item.neteaseId)
    if (!hasMatch) {
      localStorage.removeItem(key)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

const evictOldestImportCaches = (maxEntries = MAX_CACHED_IMPORTS) => {
  try {
    const entries = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (!k || !k.startsWith(MATCH_CACHE_PREFIX)) continue
      let ts = 0
      try {
        ts = Number(JSON.parse(localStorage.getItem(k) || '{}')?.ts) || 0
      } catch {}
      entries.push({ key: k, ts })
    }
    if (entries.length <= maxEntries) return
    entries.sort((a, b) => a.ts - b.ts)
    const overflow = entries.length - maxEntries
    for (let i = 0; i < overflow; i++) {
      localStorage.removeItem(entries[i].key)
    }
  } catch {}
}

export const saveCachedImport = (
  platform,
  id,
  { name, items, rawTotal = 0, truncated = false, partial = false },
  { now = Date.now() } = {}
) => {
  if (!Array.isArray(items) || !items.some(item => item && item.neteaseId)) return
  try {
    localStorage.setItem(
      matchCacheKey(platform, id),
      JSON.stringify({
        v: MATCH_CACHE_VERSION,
        ts: now,
        partial: Boolean(partial),
        rawTotal: Number(rawTotal) || items.length,
        truncated: Boolean(truncated),
        name: String(name || ''),
        items,
      })
    )
    evictOldestImportCaches(MAX_CACHED_IMPORTS)
  } catch (err) {
    console.warn('Failed to cache imported playlist:', err)
  }
}

export const clearSessionSongs = (platform, id) => {
  try {
    const prefix = `${SONGS_CACHE_PREFIX}${platform}_${id}_`
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i)
      if (k && k.startsWith(prefix)) {
        sessionStorage.removeItem(k)
      }
    }
  } catch {}
}

export const clearCachedImport = (platform, id) => {
  try {
    localStorage.removeItem(matchCacheKey(platform, id))
  } catch {}
  clearSessionSongs(platform, id)
}

const getSessionSongs = (platform, id, bitrate = DEFAULT_BITRATE, now = Date.now()) => {
  try {
    const key = songsCacheKey(platform, id, bitrate)
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.songs) || parsed.songs.length === 0) return null
    if (!parsed.templated) {
      const ts = Number(parsed.ts) || 0
      // Meting 非重定向模式返回网易云 CDN 签名直链，约 15 分钟后签名失效
      if (!ts || now - ts > SIGNED_SONGS_TTL_MS) {
        sessionStorage.removeItem(key)
        return null
      }
    }
    return parsed.songs
  } catch {
    return null
  }
}

const saveSessionSongs = (platform, id, songs, bitrate = DEFAULT_BITRATE, { templated = false, now = Date.now() } = {}) => {
  try {
    sessionStorage.setItem(
      songsCacheKey(platform, id, bitrate),
      JSON.stringify({ ts: now, templated: Boolean(templated), songs })
    )
  } catch (err) {
    console.warn('Failed to cache session songs:', err)
  }
}

const runWithConcurrency = async (items, limit, signal, worker) => {
  const results = new Array(items.length)
  let nextIndex = 0
  const runWorker = async () => {
    while (nextIndex < items.length) {
      if (signal?.aborted) return
      const current = nextIndex++
      results[current] = await worker(items[current], current)
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker())
  await Promise.all(workers)
  return results
}

const classifyImportError = (err, platform) => {
  if (err?.name === 'AbortError') return 'aborted'
  if (err instanceof WorkerHttpError) {
    const code = err.errorCode || ''
    if (code === 'bili_unavailable' || (platform === 'bilibili' && err.status === 404)) return 'bili_unavailable'
    if (code === 'spotify_not_found' || (platform === 'spotify' && err.status === 404)) return 'not_found'
    if (code.endsWith('_rate_limited') || err.status === 429) return 'service_unavailable'
    if (code === 'bad_id' || err.status === 400) return 'bad_id'
    return 'service_unavailable'
  }
  return 'service_unavailable'
}

export const readTracks = async (
  platform,
  id,
  onProgress,
  { signal, refreshTracks = false, apiBase = WORKER_API_BASE, fetchImpl } = {}
) => {
  if (!apiBase) {
    return { name: '', tracks: [], rawTotal: 0, truncated: false, error: 'service_unavailable' }
  }
  const refreshSuffix = refreshTracks ? '&refresh=1' : ''
  const cacheMode = refreshTracks ? 'no-store' : undefined

  try {
    if (platform === 'spotify') {
      const url = `${apiBase}/import/spotify?id=${encodeURIComponent(id)}${refreshSuffix}`
      const data = await fetchJsonWithTimeout(url, { timeoutMs: REQUEST_TIMEOUT_MS, signal, cache: cacheMode, fetchImpl })
      if (data?.error || !Array.isArray(data?.tracks)) {
        return { name: '', tracks: [], rawTotal: 0, truncated: false, partial: false, error: 'service_unavailable' }
      }
      return {
        name: String(data.name || ''),
        tracks: data.tracks,
        rawTotal: data.tracks.length,
        truncated: Boolean(data.truncated),
        partial: false,
        error: '',
      }
    }

    if (platform === 'bilibili') {
      const tracks = []
      let name = ''
      let rawTotal = 0
      let hasMore = true
      let partial = false
      let pn = 1

      while (hasMore && pn <= MAX_BILI_PAGES && tracks.length < MAX_BILI_TRACKS) {
        if (signal?.aborted) {
          return { name: '', tracks: [], rawTotal: 0, truncated: false, partial: false, error: 'aborted' }
        }
        const url = `${apiBase}/import/bilibili?id=${encodeURIComponent(id)}&pn=${pn}${refreshSuffix}`
        let data
        try {
          data = await fetchJsonWithTimeout(url, { timeoutMs: REQUEST_TIMEOUT_MS, signal, cache: cacheMode, fetchImpl })
        } catch (pageErr) {
          if (signal?.aborted || pageErr?.name === 'AbortError') {
            return { name: '', tracks: [], rawTotal: 0, truncated: false, partial: false, error: 'aborted' }
          }
          if (pn === 1) throw pageErr
          partial = true
          break
        }
        if (data?.error) {
          if (pn === 1) {
            const code = String(data.error)
            return {
              name: '',
              tracks: [],
              rawTotal: 0,
              truncated: false,
              partial: false,
              error: code === 'bili_unavailable' ? 'bili_unavailable' : 'service_unavailable',
            }
          }
          partial = true
          break
        }
        if (!name && data?.name) name = String(data.name)
        if (Number(data?.total) > 0) rawTotal = Number(data.total)
        const pageTracks = Array.isArray(data?.tracks) ? data.tracks : []
        for (const t of pageTracks) {
          if (tracks.length >= MAX_BILI_TRACKS) break
          tracks.push(t)
        }
        hasMore = Boolean(data?.hasMore) && pageTracks.length > 0
        pn++
        onProgress?.(0, Math.min(rawTotal || tracks.length, MAX_BILI_TRACKS))
      }

      const finalRawTotal = Math.max(rawTotal, tracks.length)
      return {
        name,
        tracks,
        rawTotal: finalRawTotal,
        truncated: !partial && finalRawTotal > tracks.length,
        partial,
        error: '',
      }
    }
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') {
      return { name: '', tracks: [], rawTotal: 0, truncated: false, error: 'aborted' }
    }
    return {
      name: '',
      tracks: [],
      rawTotal: 0,
      truncated: false,
      error: classifyImportError(err, platform),
    }
  }

  return { name: '', tracks: [], rawTotal: 0, truncated: false, error: 'unsupported_platform' }
}

const createTrackReuseLookup = (prevItems) => {
  if (!Array.isArray(prevItems) || prevItems.length === 0) return null
  const byBvid = new Map()
  const byTitleDuration = new Map()
  const byTitleArtist = new Map()

  for (const item of prevItems) {
    if (!item || !item.neteaseId) continue
    const title = String(item.title || '').trim()
    const artist = String(item.artist || '').trim()
    const bvid = String(item.bvid || '').trim()
    const durationMs = Number(item.durationMs) || 0
    if (bvid && !byBvid.has(bvid)) byBvid.set(bvid, item)
    if (title && durationMs > 0) {
      const tdKey = `${title}\0${artist}\0${durationMs}`
      if (!byTitleDuration.has(tdKey)) byTitleDuration.set(tdKey, item)
    }
    if (title) {
      const taKey = `${title}\0${artist}`
      if (!byTitleArtist.has(taKey)) byTitleArtist.set(taKey, item)
    }
  }

  return (track) => {
    const bvid = String(track.bvid || '').trim()
    if (bvid && byBvid.has(bvid)) return byBvid.get(bvid)
    const q = String(track.query || track.title || '').trim()
    const title = String(track.title || q).trim()
    const artist = String(track.artistHint ?? track.artist ?? '').trim()
    const durationMs = Number(track.durationMs) || 0
    if (title && durationMs > 0) {
      const hit = byTitleDuration.get(`${title}\0${artist}\0${durationMs}`)
      if (hit) return hit
    }
    return title ? (byTitleArtist.get(`${title}\0${artist}`) || null) : null
  }
}

const hasMatchedSequenceChanged = (prevItems, nextItems) => {
  if (!Array.isArray(prevItems) || !Array.isArray(nextItems)) return true
  const prevIds = prevItems.filter(x => x && x.neteaseId).map(x => String(x.neteaseId))
  const nextIds = nextItems.filter(x => x && x.neteaseId).map(x => String(x.neteaseId))
  if (prevIds.length !== nextIds.length) return true
  return prevIds.some((id, idx) => id !== nextIds[idx])
}

export const matchTracks = async (
  tracks,
  onProgress,
  { signal, reuseLookup = null, apiBase = WORKER_API_BASE, fetchImpl } = {}
) => {
  const total = tracks.length
  let done = 0
  let failedCount = 0
  onProgress?.(0, total)

  const items = await runWithConcurrency(tracks, MATCH_CONCURRENCY, signal, async (track) => {
    if (signal?.aborted) return null
    const q = String(track.query || track.title || '').trim()
    const artist = String(track.artistHint ?? track.artist ?? '').trim()
    const duration = Number(track.durationMs) || 0
    const bvid = String(track.bvid || '').trim()

    const reused = reuseLookup?.(track)
    if (reused?.neteaseId) {
      done++
      if (!signal?.aborted) onProgress?.(done, total)
      return {
        title: String(track.title || q),
        artist,
        bvid,
        durationMs: duration,
        neteaseId: String(reused.neteaseId),
        cover: String(reused.cover || ''),
        matchedName: String(reused.matchedName || ''),
        matchedArtist: String(reused.matchedArtist || ''),
      }
    }

    let match = null
    if ((q || bvid) && apiBase) {
      try {
        const params = new URLSearchParams()
        if (q) params.set('q', q)
        if (artist) params.set('artist', artist)
        if (duration > 0) params.set('duration', String(duration))
        if (bvid) params.set('bvid', bvid)
        const data = await fetchJsonWithTimeout(`${apiBase}/match/netease?${params.toString()}`, {
          timeoutMs: REQUEST_TIMEOUT_MS,
          signal,
          fetchImpl,
        })
        if (data?.error) {
          failedCount++
        } else {
          match = data?.match || null
        }
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') return null
        failedCount++
        console.warn('Netease match failed:', q, err)
      }
    }

    done++
    if (!signal?.aborted) {
      onProgress?.(done, total)
    }

    return {
      title: String(track.title || q),
      artist,
      bvid,
      durationMs: duration,
      neteaseId: match?.id ? String(match.id) : null,
      cover: match?.cover ? String(match.cover) : '',
      matchedName: match?.name ? String(match.name) : '',
      matchedArtist: match?.artist ? String(match.artist) : '',
    }
  })

  return {
    items: items.filter(Boolean),
    failedCount,
    aborted: Boolean(signal?.aborted),
  }
}

const formatCoverUrl = (cover, fallback = '') => {
  if (!cover) return fallback
  const httpsUrl = String(cover).replace(/^http:\/\//i, 'https://')
  return httpsUrl.includes('?') ? httpsUrl : `${httpsUrl}?param=300y300`
}

const canTemplateUrl = (url, sampleId) => {
  if (typeof url !== 'string' || !url) return false
  return /[?&]type=url(?:&|$)/.test(url)
    && new RegExp(`[?&]id=${sampleId}(?:&|$)`).test(url)
    && !/[?&]auth=/.test(url)
}

export const replaceIdParam = (url, _sampleId, targetId) => {
  return String(url || '').replace(/([?&])id=[^&]+/, `$1id=${encodeURIComponent(targetId)}`)
}

export const buildSongs = async (
  platform,
  id,
  items,
  { bitrate = DEFAULT_BITRATE, refresh = false, signal, fetchSongByIdImpl, now = Date.now() } = {}
) => {
  if (signal?.aborted) return []
  // 已匹配的网易云曲目可直接按 ID 重建各能力链，不复用旧会话的签名直链或歌词。
  if (!fetchSongByIdImpl) {
    return items.filter(item => item?.neteaseId).map(item => normalizeSong({
      id: item.neteaseId,
      name: item.matchedName || item.title,
      artist: item.matchedArtist || item.artist,
      cover: formatCoverUrl(item.cover),
    }, 'netease', bitrate)).filter(Boolean)
  }

  // 外部单曲解析器仍可使用原来的模板/短期直链缓存策略。
  const cachedSongs = refresh ? null : getSessionSongs(platform, id, bitrate, now)
  if (cachedSongs) return cachedSongs

  const matchedItems = items.filter(item => item && item.neteaseId)
  if (matchedItems.length === 0) return []

  let sample = null
  let sampleIndex = -1
  const probeLimit = Math.min(matchedItems.length, MAX_SAMPLE_PROBES)
  for (let i = 0; i < probeLimit; i++) {
    if (signal?.aborted) return []
    const fetched = await fetchSongByIdImpl('netease', matchedItems[i].neteaseId, bitrate, { signal })
    if (fetched && fetched.url) {
      sample = fetched
      sampleIndex = i
      break
    }
  }
  if (!sample || signal?.aborted) return []

  const sampleId = matchedItems[sampleIndex].neteaseId
  const templated = canTemplateUrl(sample.url, sampleId)
  let songs = []

  if (templated) {
    const templateLrc = typeof sample.lrc === 'string'
      && /^https?:\/\//i.test(sample.lrc)
      && new RegExp(`[?&]id=${sampleId}(?:&|$)`).test(sample.lrc)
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
    const resolved = await runWithConcurrency(matchedItems, MATCH_CONCURRENCY, signal, async (item, idx) => {
      if (signal?.aborted) return null
      if (idx === sampleIndex) return sample
      return fetchSongByIdImpl('netease', item.neteaseId, bitrate, { signal })
    })
    if (signal?.aborted) return []
    songs = resolved.filter(Boolean)
  }

  if (songs.length > 0 && !signal?.aborted) {
    saveSessionSongs(platform, id, songs, bitrate, { templated, now })
  }
  return songs
}

export const loadImportedPlaylist = async (
  platform,
  id,
  { refresh = false, syncTracks = false, bitrate = DEFAULT_BITRATE, onProgress, signal, deps = {} } = {}
) => {
  const nowFn = deps.now || Date.now
  const apiBase = 'apiBase' in deps ? deps.apiBase : WORKER_API_BASE
  const fetchImpl = deps.fetchImpl
  const fetchSongByIdImpl = deps.fetchSongByIdImpl

  const prevCached = getCachedImport(platform, id, { now: nowFn() })
  let cached = (refresh || syncTracks) ? null : prevCached
  let bypassSessionSongs = Boolean(refresh)

  if (!cached) {
    const { name, tracks, rawTotal, truncated, partial, error } = await readTracks(platform, id, onProgress, {
      signal,
      refreshTracks: Boolean(refresh || syncTracks),
      apiBase,
      fetchImpl,
    })
    if (error || tracks.length === 0) {
      return {
        name: defuseHtml(name),
        songs: [],
        matched: 0,
        total: tracks.length,
        rawTotal: rawTotal || tracks.length,
        truncated: Boolean(truncated),
        error: error || 'empty',
      }
    }

    const reuseLookup = (!refresh && syncTracks && prevCached)
      ? createTrackReuseLookup(prevCached.items)
      : null

    const { items, failedCount, aborted } = await matchTracks(tracks, onProgress, {
      signal,
      reuseLookup,
      apiBase,
      fetchImpl,
    })
    if (aborted || signal?.aborted) {
      return {
        name: defuseHtml(name),
        songs: [],
        matched: 0,
        total: tracks.length,
        rawTotal: rawTotal || tracks.length,
        truncated: Boolean(truncated),
        error: 'aborted',
      }
    }

    const matchedCount = items.filter(item => item && item.neteaseId).length
    if (matchedCount === 0) {
      return {
        name: defuseHtml(name),
        songs: [],
        matched: 0,
        total: items.length,
        rawTotal: rawTotal || items.length,
        truncated: Boolean(truncated),
        error: failedCount > 0 ? 'service_unavailable' : 'no_match',
      }
    }

    cached = {
      name,
      items,
      rawTotal: rawTotal || items.length,
      truncated: Boolean(truncated),
      partial: Boolean(partial || failedCount > 0),
    }
    if (refresh || !prevCached || hasMatchedSequenceChanged(prevCached.items, items)) {
      bypassSessionSongs = true
      clearSessionSongs(platform, id)
    }
    saveCachedImport(platform, id, cached, { now: nowFn() })
  }

  const matchedCount = cached.items.filter(item => item && item.neteaseId).length
  const songs = matchedCount > 0
    ? await buildSongs(platform, id, cached.items, {
      bitrate,
      refresh: bypassSessionSongs,
      signal,
      fetchSongByIdImpl,
      now: nowFn(),
    })
    : []

  if (signal?.aborted) {
    return {
      name: defuseHtml(cached.name || ''),
      songs: [],
      matched: 0,
      total: cached.items.length,
      rawTotal: cached.rawTotal || cached.items.length,
      truncated: Boolean(cached.truncated),
      error: 'aborted',
    }
  }

  const error = matchedCount > 0 && songs.length === 0 ? 'meting_unavailable' : ''

  return {
    name: defuseHtml(cached.name || ''),
    songs,
    matched: matchedCount,
    total: cached.items.length,
    rawTotal: cached.rawTotal || cached.items.length,
    truncated: Boolean(cached.truncated),
    error,
  }
}
