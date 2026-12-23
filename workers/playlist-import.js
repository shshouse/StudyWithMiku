import {
  BROWSER_UA,
  PLAYLIST_ID_PATTERN,
  getCorsHeaders,
  isOriginAllowed,
  jsonResponse,
  withCors,
} from './http.js'

const SPOTIFY_ID_PATTERN = /^[A-Za-z0-9]{22}$/
const BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/
const UPSTREAM_TIMEOUT_MS = 4500
const MAX_SPOTIFY_HTML_BYTES = 1_500_000
const SPOTIFY_EMBED_TRACK_LIMIT = 100
const IMPORT_EDGE_TTL_SECONDS = 600
const MATCH_HIT_EDGE_TTL_SECONDS = 604800
const MATCH_MISS_EDGE_TTL_SECONDS = 600
const REFRESH_COOLDOWN_MS = 5000

const IMPORT_PATHS = new Set([
  '/import/spotify',
  '/import/bilibili',
  '/match/netease',
])

export const isPlaylistImportPath = (pathname) => IMPORT_PATHS.has(pathname)

class UpstreamError extends Error {
  constructor(code, status = 502) {
    super(code)
    this.code = code
    this.status = status
  }
}

const readTextWithLimit = async (response, maxBytes) => {
  const declared = Number.parseInt(response.headers.get('content-length') || '', 10)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.()
    throw new UpstreamError('response_too_large', 502)
  }
  if (!response.body) {
    const text = await response.text()
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new UpstreamError('response_too_large', 502)
    }
    return text
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let totalBytes = 0
  let out = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel()
        throw new UpstreamError('response_too_large', 502)
      }
      out += decoder.decode(value, { stream: true })
    }
    out += decoder.decode()
    return out
  } finally {
    reader.releaseLock()
  }
}

const fetchWithTimeout = async (url, options, fetchImpl, readBody, timeoutMs = UPSTREAM_TIMEOUT_MS) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal })
    return await readBody(response)
  } catch (err) {
    if (err instanceof UpstreamError) throw err
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      throw new UpstreamError('upstream_timeout', 504)
    }
    throw new UpstreamError('upstream_unreachable', 502)
  } finally {
    clearTimeout(timer)
  }
}

export const parseSpotifyEmbed = (html) => {
  if (typeof html !== 'string' || !html) return null
  const match = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)
  if (!match) return null
  try {
    const json = JSON.parse(match[1])
    const entity = json?.props?.pageProps?.state?.data?.entity
    if (!entity || !Array.isArray(entity.trackList)) return null
    const name = String(entity.name || entity.title || '').trim().slice(0, 100)
    const tracks = entity.trackList
      .filter(item => item && typeof item.title === 'string' && item.title.trim())
      .map(item => ({
        title: item.title.trim(),
        artist: String(item.subtitle || '').trim(),
        durationMs: Number(item.duration) || 0,
      }))
    // Spotify Embed 的 __NEXT_DATA__ 不含总曲目数字段，且固定最多返回 100 首
    return {
      name,
      tracks,
      truncated: tracks.length >= SPOTIFY_EMBED_TRACK_LIMIT,
    }
  } catch {
    return null
  }
}

const BILI_BRACKET_NOISE = /MV|PV|翻唱|cover|中字|字幕|4K|1080|Hi-?Res|无损|高音质|官方|完整版|live|歌词|动态歌词|東方|东方|Vocaloid|BGM|纯音乐|钢琴|Piano/i

const stripBiliNoise = (raw) => {
  let text = raw.replace(/\s*[|｜]\s*.+$/, '')
  if (!text.trim()) text = raw
  text = text.replace(/^(?:4k|1080p|60fps|hi-?res)\s*(?=[【\[])/i, '')
  text = text.replace(/【[^】]*】/g, ' ')
  if (!text.trim()) {
    text = raw.replace(/[【】]/g, ' ')
  }
  text = text.replace(/\[[^\]]*\]/g, (block) => (BILI_BRACKET_NOISE.test(block) ? ' ' : block))
  text = text.replace(/[（(][^）)]*(?:feat\.?|ft\.?|cover|翻唱|official|mv|pv|live|ver\.?|version|中字|字幕|无损|完整版)[^）)]*[）)]/gi, ' ')
  text = text.replace(/(?:^|\s)(?:official\s*(?:music\s*)?video|official|mv|pv|官方版?|完整版|纯享版|高音质|无损|4k|1080p)(?=\s|$)/gi, ' ')
  return text.replace(/\s+/g, ' ').trim()
}

export const cleanBiliTitle = (title) => {
  const raw = String(title || '').trim()
  if (!raw) return { query: '', artistHint: '' }

  const quoted = raw.match(/[『「《]([^』」》]+)[』」》]/)
  if (quoted && quoted[1].trim()) {
    const inner = quoted[1].trim().slice(0, 60)
    const shell = stripBiliNoise(raw.replace(quoted[0], ' \0 '))
    const before = shell.match(/^(.+?)\s*(?:-|—|–|／)\s*\0/)
    const after = shell.match(/\0\s*(?:-|—|–|／|\bby\b)\s*(.+?)$/i)
    const artistHint = (before?.[1] || after?.[1] || '').replace(/\0/g, '').trim().slice(0, 40)
    return { query: inner, artistHint }
  }

  const text = stripBiliNoise(raw)

  const sep = text.match(/^(.+?)\s*(?:-|—|–|／)\s*(.+)$/)
  if (sep && sep[1].trim() && sep[2].trim()) {
    return {
      query: sep[2].trim().slice(0, 60),
      artistHint: sep[1].trim().slice(0, 40),
    }
  }

  const byMatch = text.match(/^(.+?)\s+by\s+(.+)$/i)
  if (byMatch && byMatch[1].trim() && byMatch[2].trim()) {
    return {
      query: byMatch[1].trim().slice(0, 60),
      artistHint: byMatch[2].trim().slice(0, 40),
    }
  }

  return {
    query: (text || raw).slice(0, 60),
    artistHint: '',
  }
}

const toHalfWidth = (str) => String(str || '')
  .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
  .replace(/\u3000/g, ' ')

const normalizeMatchText = (str) => {
  const half = toHalfWidth(str).toLowerCase()
  const withoutBrackets = half.replace(/[（(][^）)]*[）)]|\[[^\]]*\]|【[^】]*】/g, ' ')
  const base = withoutBrackets.replace(/[^\p{L}\p{N}]/gu, '')
  return base || half.replace(/[^\p{L}\p{N}]/gu, '')
}

const splitNormalizedArtists = (artist) => String(artist || '')
  .split(/[,，/、&＆]+|\b(?:feat\.?|ft\.?)\b/i)
  .map(normalizeMatchText)
  .filter(Boolean)

const isArtistHit = (artist, song) => {
  const trackArtists = splitNormalizedArtists(artist)
  const songArtists = Array.isArray(song?.ar)
    ? song.ar.map(a => normalizeMatchText(a?.name)).filter(Boolean)
    : []
  if (trackArtists.length === 0 || songArtists.length === 0) return false
  return trackArtists.some(ta => songArtists.some(sa => ta.includes(sa) || sa.includes(ta)))
}

export const scoreNeteaseCandidate = ({ title, artist, durationMs } = {}, song) => {
  if (!song || !song.id) return 0
  let score = 0

  const trackTitle = normalizeMatchText(title)
  const songTitle = normalizeMatchText(song.name)
  let titleExact = false
  let titlePartial = false
  if (trackTitle && songTitle) {
    if (trackTitle === songTitle) {
      score += 0.6
      titleExact = true
    } else if (trackTitle.includes(songTitle) || songTitle.includes(trackTitle)) {
      titlePartial = true
      const shorter = Math.min(trackTitle.length, songTitle.length)
      const longer = Math.max(trackTitle.length, songTitle.length)
      const ratio = longer > 0 ? shorter / longer : 0
      score += shorter >= 2 && ratio >= 0.5 ? 0.4 : 0.2
    }
  }

  const hasTrackArtist = splitNormalizedArtists(artist).length > 0
  const hasSongArtist = Array.isArray(song.ar) && song.ar.some(a => normalizeMatchText(a?.name))
  let artistMatched = false
  if (hasTrackArtist && hasSongArtist) {
    artistMatched = isArtistHit(artist, song)
    if (artistMatched) {
      score += 0.3
    } else if (titlePartial && !titleExact) {
      score -= 0.15
    }
  }

  const targetDuration = Number(durationMs) || 0
  const songDuration = Number(song.dt) || 0
  if (targetDuration > 0 && songDuration > 0) {
    const diff = Math.abs(songDuration - targetDuration)
    if (diff <= 5000) {
      score += 0.1
    } else if (diff > 30000 && !artistMatched) {
      score -= 0.25
    }
  }

  return Math.max(0, Math.round(score * 100) / 100)
}

const getNeteasePlayabilityRank = (song) => {
  const st = song?.privilege?.st
  // 网易云协议中 st === -200 为无版权下架灰歌（st === -1 仅为 VIP 曲目，仍可能播放）
  if (st === -200) return -1

  const fee = song?.fee
  const pl = song?.privilege?.pl
  if (st === undefined && fee === undefined && pl === undefined) return 1

  const hasCopyright = st === undefined || st >= 0
  const isFree = fee === 0 || fee === 8 || (typeof pl === 'number' && pl > 0)
  if (hasCopyright && isFree) return 3
  if (hasCopyright) return 2
  if (fee === 0 || fee === 8) return 1
  return 0
}

const normalizeExactName = (str) => toHalfWidth(str).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const isSameSongIdentity = (a, b) => {
  if (!a || !b) return false
  const nameA = normalizeExactName(a.name)
  const nameB = normalizeExactName(b.name)
  if (!nameA || nameA !== nameB) return false

  const artistsA = Array.isArray(a.ar)
    ? a.ar.map(x => normalizeMatchText(x?.name)).filter(Boolean).sort().join(',')
    : ''
  const artistsB = Array.isArray(b.ar)
    ? b.ar.map(x => normalizeMatchText(x?.name)).filter(Boolean).sort().join(',')
    : ''
  return Boolean(artistsA) && artistsA === artistsB
}

export const pickBestMatch = (track, songs, threshold = 0.4) => {
  if (!Array.isArray(songs) || songs.length === 0) return null
  let best = null
  let bestScore = -1
  let bestRank = -1
  for (const song of songs) {
    const rank = getNeteasePlayabilityRank(song)
    if (rank < 0) continue
    const score = scoreNeteaseCandidate(track, song)
    if (score < threshold) continue

    if (!best) {
      best = song
      bestScore = score
      bestRank = rank
      continue
    }

    const sameSong = isSameSongIdentity(song, best)
    const isBetter = sameSong && Math.abs(score - bestScore) <= 0.1
      ? (rank > bestRank || (rank === bestRank && score > bestScore))
      : score > bestScore

    if (isBetter) {
      best = song
      bestScore = score
      bestRank = rank
    }
  }
  if (!best) return null
  return {
    id: String(best.id),
    name: String(best.name || ''),
    artist: Array.isArray(best.ar) ? best.ar.map(a => a?.name).filter(Boolean).join(' / ') : '',
    cover: String(best.al?.picUrl || ''),
    score: bestScore,
  }
}

const pickSwappedMatch = ({ title, artist, durationMs }, songs) => {
  if (!title || !artist || !Array.isArray(songs)) return null
  const swappedEligible = songs.filter(song => {
    const songTitle = normalizeMatchText(song?.name)
    const swappedTitle = normalizeMatchText(artist)
    return Boolean(songTitle && swappedTitle && (songTitle === swappedTitle || songTitle.includes(swappedTitle) || swappedTitle.includes(songTitle)))
      && isArtistHit(title, song)
  })
  return pickBestMatch({ title: artist, artist: title, durationMs }, swappedEligible, 0.7)
}

export const extractBiliMetaCandidates = (detail) => {
  if (!detail || typeof detail !== 'object') return []
  const candidates = []
  const seen = new Set()
  const pushCandidate = (query, artistHint = '') => {
    const q = String(query || '').trim().slice(0, 60)
    const a = String(artistHint || '').trim().slice(0, 40)
    if (!q || q.length < 2) return
    const key = `${q.toLowerCase()}|${a.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ query: q, artistHint: a })
  }

  const tags = Array.isArray(detail.Tags) ? detail.Tags : []
  for (const tag of tags) {
    if (!tag) continue
    const isBgm = tag.tag_type === 'bgm' || Boolean(tag.music_id)
    if (!isBgm) continue
    const rawName = String(tag.tag_name || '').trim().replace(/^发现\s*/, '')
    if (!rawName) continue
    const cleaned = cleanBiliTitle(rawName)
    pushCandidate(cleaned.query, cleaned.artistHint)
  }

  const desc = String(detail.View?.desc || '')
  if (desc) {
    const lineRegex = /(?:^|[\n\r])\s*(?:bgm|背景音乐|原曲|曲名|歌名|音乐|music|song)\s*[:：]\s*([^\n\r]{2,80})/gi
    let m
    while ((m = lineRegex.exec(desc)) !== null && candidates.length < 3) {
      const val = m[1].trim()
      if (!val || /^https?:\/\//i.test(val)) continue
      const cleaned = cleanBiliTitle(val)
      pushCandidate(cleaned.query, cleaned.artistHint)
    }
  }

  return candidates.slice(0, 3)
}

const fetchBiliVideoDetail = async (bvid, fetchImpl) => {
  if (!BVID_PATTERN.test(bvid)) return null
  try {
    return await fetchWithTimeout(
      `https://api.bilibili.com/x/web-interface/view/detail?bvid=${encodeURIComponent(bvid)}`,
      {
        headers: {
          Referer: 'https://www.bilibili.com/',
          'User-Agent': BROWSER_UA,
        },
      },
      fetchImpl,
      async (upstream) => {
        if (!upstream.ok) return null
        const data = await upstream.json()
        return data?.code === 0 && data?.data ? data.data : null
      },
      3500
    )
  } catch {
    return null
  }
}

const searchNeteaseSongs = async (keyword, fetchImpl) => {
  const url = `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(keyword)}&type=1&limit=5`
  return fetchWithTimeout(
    url,
    {
      headers: { Referer: 'https://music.163.com/', 'User-Agent': BROWSER_UA },
    },
    fetchImpl,
    async (upstream) => {
      if (!upstream.ok) {
        throw new UpstreamError(
          upstream.status === 429 ? 'netease_rate_limited' : `netease_http_${upstream.status}`,
          upstream.status === 429 ? 429 : 502
        )
      }
      const data = await upstream.json()
      const code = Number(data?.code)
      if (code !== 200) {
        const isRiskControl = code === -460 || code === -462 || code === 405
        throw new UpstreamError(
          isRiskControl ? 'netease_rate_limited' : `netease_code_${Number.isFinite(code) ? code : 'invalid'}`,
          isRiskControl ? 429 : 502
        )
      }
      return Array.isArray(data?.result?.songs) ? data.result.songs : []
    }
  )
}

const buildEdgeCacheKey = (url, allowedParams) => {
  const canonical = new URL(`https://playlist-import.internal${url.pathname}`)
  for (const key of allowedParams) {
    const val = String(url.searchParams.get(key) || '').trim()
    if (val) canonical.searchParams.set(key, val)
  }
  return new Request(canonical.toString(), { method: 'GET' })
}

const putEdgeCache = async (cache, ctx, cacheKey, data, ttlSeconds, nowMs = Date.now()) => {
  if (!cache || ttlSeconds <= 0) return
  const cacheable = jsonResponse(data, {
    headers: {
      'Cache-Control': `public, max-age=${ttlSeconds}`,
      'X-Cached-At': String(nowMs),
    },
  })
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(Promise.resolve(cache.put(cacheKey, cacheable)).catch(() => {}))
  } else {
    await cache.put(cacheKey, cacheable)
  }
}

const shouldUseEdgeHit = (hit, forceRefresh, nowMs) => {
  if (!hit) return false
  if (!forceRefresh) return true
  const cachedAt = Number(hit.headers.get('X-Cached-At')) || 0
  return cachedAt > 0 && nowMs - cachedAt < REFRESH_COOLDOWN_MS
}

const serveCachedResponse = (hit, origin, env, { noStore = false } = {}) => {
  const res = withCors(hit, origin, env)
  res.headers.delete('X-Cached-At')
  if (noStore) {
    res.headers.set('Cache-Control', 'no-store')
  }
  return res
}

const logImportError = (pathname, err) => {
  console.error(JSON.stringify({
    message: 'playlist import error',
    path: pathname,
    code: err?.code || 'unexpected_error',
    error: err instanceof Error ? err.message : String(err),
  }))
}

export const handlePlaylistImportRequest = async (request, env = {}, ctx = null, deps = {}) => {
  const fetchImpl = deps.fetchImpl || fetch
  const cache = 'cache' in deps ? deps.cache : globalThis.caches?.default
  const nowFn = deps.now || Date.now
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')

  if (!isOriginAllowed(origin, env)) {
    return new Response('Forbidden', { status: 403 })
  }
  const cors = getCorsHeaders(origin, env)

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'method_not_allowed' }, { status: 405, headers: cors })
  }

  if (url.pathname === '/import/spotify') {
    const id = String(url.searchParams.get('id') || '').trim()
    if (!SPOTIFY_ID_PATTERN.test(id)) {
      return jsonResponse({ error: 'bad_id' }, { status: 400, headers: cors })
    }
    const forceRefresh = url.searchParams.get('refresh') === '1'
    const cacheKey = buildEdgeCacheKey(url, ['id'])
    const hit = cache ? await cache.match(cacheKey) : null
    if (shouldUseEdgeHit(hit, forceRefresh, nowFn())) {
      return serveCachedResponse(hit, origin, env, { noStore: forceRefresh })
    }

    try {
      const html = await fetchWithTimeout(
        `https://open.spotify.com/embed/playlist/${id}`,
        { headers: { 'User-Agent': BROWSER_UA } },
        fetchImpl,
        async (upstream) => {
          if (!upstream.ok) {
            throw new UpstreamError(
              upstream.status === 404 ? 'spotify_not_found' : `spotify_http_${upstream.status}`,
              upstream.status === 404 ? 404 : 502
            )
          }
          return readTextWithLimit(upstream, MAX_SPOTIFY_HTML_BYTES)
        }
      )
      const parsed = parseSpotifyEmbed(html)
      if (!parsed) {
        return jsonResponse({ error: 'parse_failed' }, { status: 502, headers: cors })
      }
      if (parsed.tracks.length > 0) {
        await putEdgeCache(cache, ctx, cacheKey, parsed, IMPORT_EDGE_TTL_SECONDS, nowFn())
      }
      return jsonResponse(parsed, {
        headers: {
          ...cors,
          'Cache-Control': (!forceRefresh && parsed.tracks.length > 0)
            ? `public, max-age=${IMPORT_EDGE_TTL_SECONDS}`
            : 'no-store',
        },
      })
    } catch (err) {
      logImportError(url.pathname, err)
      const status = err instanceof UpstreamError ? err.status : 502
      const code = err instanceof UpstreamError ? err.code : 'upstream_unreachable'
      return jsonResponse({ error: code }, { status, headers: cors })
    }
  }

  if (url.pathname === '/import/bilibili') {
    const id = String(url.searchParams.get('id') || '').trim()
    if (!PLAYLIST_ID_PATTERN.test(id)) {
      return jsonResponse({ error: 'bad_id' }, { status: 400, headers: cors })
    }
    const forceRefresh = url.searchParams.get('refresh') === '1'
    const pnRaw = Number.parseInt(url.searchParams.get('pn') || '1', 10)
    const pn = Number.isFinite(pnRaw) ? Math.min(Math.max(pnRaw, 1), 50) : 1
    url.searchParams.set('pn', String(pn))

    const cacheKey = buildEdgeCacheKey(url, ['id', 'pn'])
    const hit = cache ? await cache.match(cacheKey) : null
    if (shouldUseEdgeHit(hit, forceRefresh, nowFn())) {
      return serveCachedResponse(hit, origin, env, { noStore: forceRefresh })
    }

    try {
      const payload = await fetchWithTimeout(
        `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${id}&pn=${pn}&ps=20&platform=web`,
        {
          headers: {
            Referer: 'https://www.bilibili.com/',
            'User-Agent': BROWSER_UA,
          },
        },
        fetchImpl,
        async (upstream) => {
          if (!upstream.ok) {
            throw new UpstreamError(
              upstream.status === 429 ? 'bili_rate_limited' : `bili_http_${upstream.status}`,
              upstream.status === 429 ? 429 : 502
            )
          }
          const data = await upstream.json()
          const code = Number(data?.code)
          if (code !== 0) {
            const isRateLimit = code === -352 || code === -412 || code === -509
            const isUnavailable = code === -400 || code === -403 || code === -404
            throw new UpstreamError(
              isRateLimit ? 'bili_rate_limited' : (isUnavailable ? 'bili_unavailable' : `bili_${code}`),
              isRateLimit ? 429 : (isUnavailable ? 404 : 502)
            )
          }
          return data
        }
      )

      const info = payload.data?.info || {}
      const medias = Array.isArray(payload.data?.medias) ? payload.data.medias : []
      const tracks = medias
        .filter(m => m && m.title !== '已失效视频' && (Number(m.attr) & 9) === 0)
        .map(m => {
          const cleaned = cleanBiliTitle(m.title)
          return {
            title: String(m.title || '').trim(),
            query: cleaned.query,
            artistHint: cleaned.artistHint,
            durationMs: (Number(m.duration) || 0) * 1000,
            bvid: String(m.bvid || ''),
          }
        })

      const body = {
        name: String(info.title || '').trim().slice(0, 100),
        total: Number(info.media_count) || 0,
        hasMore: Boolean(payload.data?.has_more),
        tracks,
      }
      if (tracks.length > 0) {
        await putEdgeCache(cache, ctx, cacheKey, body, IMPORT_EDGE_TTL_SECONDS, nowFn())
      }
      return jsonResponse(body, {
        headers: {
          ...cors,
          'Cache-Control': (!forceRefresh && tracks.length > 0)
            ? `public, max-age=${IMPORT_EDGE_TTL_SECONDS}`
            : 'no-store',
        },
      })
    } catch (err) {
      logImportError(url.pathname, err)
      const status = err instanceof UpstreamError ? err.status : 502
      const code = err instanceof UpstreamError ? err.code : 'upstream_unreachable'
      return jsonResponse({ error: code }, { status, headers: cors })
    }
  }

  if (url.pathname === '/match/netease') {
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 100)
    const artist = String(url.searchParams.get('artist') || '').trim().slice(0, 60)
    const durationMs = Math.max(0, Number(url.searchParams.get('duration')) || 0)
    const bvidRaw = String(url.searchParams.get('bvid') || '').trim()
    const bvid = BVID_PATTERN.test(bvidRaw) ? bvidRaw : ''

    if (!q && !bvid) {
      return jsonResponse({ match: null }, { headers: cors })
    }

    const normalizedUrl = new URL(url.origin + url.pathname)
    if (q) normalizedUrl.searchParams.set('q', q)
    if (artist) normalizedUrl.searchParams.set('artist', artist)
    if (durationMs > 0) normalizedUrl.searchParams.set('duration', String(durationMs))
    if (bvid) normalizedUrl.searchParams.set('bvid', bvid)

    const cacheKey = buildEdgeCacheKey(normalizedUrl, ['q', 'artist', 'duration', 'bvid'])
    const hit = cache ? await cache.match(cacheKey) : null
    if (hit) return serveCachedResponse(hit, origin, env)

    try {
      let match = null
      if (q) {
        const firstKeyword = artist ? `${q} ${artist}` : q
        const firstSongs = await searchNeteaseSongs(firstKeyword, fetchImpl)
        match = pickBestMatch({ title: q, artist, durationMs }, firstSongs)
        if (artist) {
          const swapped = pickSwappedMatch({ title: q, artist, durationMs }, firstSongs)
          if (swapped && (!match || swapped.score > match.score)) {
            match = swapped
          }
        }
        if (!match && artist) {
          const fallbackSongs = await searchNeteaseSongs(q, fetchImpl)
          match = pickBestMatch({ title: q, artist, durationMs }, fallbackSongs)
        }
      }
      if (!match && bvid) {
        const detail = await fetchBiliVideoDetail(bvid, fetchImpl)
        const metaCandidates = extractBiliMetaCandidates(detail)
        for (const cand of metaCandidates) {
          const kw = cand.artistHint ? `${cand.query} ${cand.artistHint}` : cand.query
          const songs = await searchNeteaseSongs(kw, fetchImpl)
          match = pickBestMatch({ title: cand.query, artist: cand.artistHint, durationMs: 0 }, songs)
          if (!match && cand.artistHint) {
            match = pickSwappedMatch({ title: cand.query, artist: cand.artistHint, durationMs: 0 }, songs)
          }
          if (match) break
        }
      }

      const body = { match }
      const ttl = match ? MATCH_HIT_EDGE_TTL_SECONDS : MATCH_MISS_EDGE_TTL_SECONDS
      await putEdgeCache(cache, ctx, cacheKey, body, ttl, nowFn())
      return jsonResponse(body, {
        headers: {
          ...cors,
          'Cache-Control': `public, max-age=${ttl}`,
        },
      })
    } catch (err) {
      logImportError(url.pathname, err)
      const status = err instanceof UpstreamError ? err.status : 502
      const code = err instanceof UpstreamError ? err.code : 'upstream_unreachable'
      return jsonResponse(
        { match: null, error: code },
        { status, headers: { ...cors, 'Cache-Control': 'no-store' } }
      )
    }
  }

  return new Response('Not Found', { status: 404, headers: cors })
}
