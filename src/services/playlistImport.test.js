import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getCachedImport,
  saveCachedImport,
  replaceIdParam,
  loadImportedPlaylist,
} from './playlistImport.js'

const createMockStorage = () => {
  const map = new Map()
  return {
    get length() { return map.size },
    key(i) { return Array.from(map.keys())[i] ?? null },
    getItem(k) { return map.has(k) ? map.get(k) : null },
    setItem(k, v) { map.set(k, String(v)) },
    removeItem(k) { map.delete(k) },
    clear() { map.clear() },
  }
}

const installStorages = (t) => {
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const local = createMockStorage()
  const session = createMockStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true, writable: true })
  t.after(() => {
    prevLocal ? Object.defineProperty(globalThis, 'localStorage', prevLocal) : delete globalThis.localStorage
    prevSession ? Object.defineProperty(globalThis, 'sessionStorage', prevSession) : delete globalThis.sessionStorage
  })
  return { local, session }
}

test('0-match or upstream risk-control failure never writes dead cache to localStorage and classifies error', async (t) => {
  const { local } = installStorages(t)

  const rateLimitedRes = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', {
    deps: {
      apiBase: 'https://worker.example',
      fetchImpl: async (url) => {
        if (url.includes('/import/spotify')) {
          return new Response(JSON.stringify({
            name: '我的 #2 歌单',
            tracks: [{ title: 'fill up', artist: 'Seren Azuma', durationMs: 268036 }],
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ error: 'netease_rate_limited' }), { status: 429 })
      },
      fetchSongByIdImpl: async () => null,
    },
  })

  assert.equal(rateLimitedRes.error, 'service_unavailable')
  assert.equal(rateLimitedRes.matched, 0)
  assert.equal(getCachedImport('spotify', '676XV7gNciksY7Hdid8AQY'), null)
  assert.equal(local.length, 0)

  const trueNoMatchRes = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', {
    deps: {
      apiBase: 'https://worker.example',
      fetchImpl: async (url) => {
        if (url.includes('/import/spotify')) {
          return new Response(JSON.stringify({
            name: '纯视频合集',
            tracks: [{ title: '游戏实况第一期', artist: 'UP', durationMs: 600000 }],
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ match: null }), { status: 200 })
      },
      fetchSongByIdImpl: async () => null,
    },
  })

  assert.equal(trueNoMatchRes.error, 'no_match')
  assert.equal(getCachedImport('spotify', '676XV7gNciksY7Hdid8AQY'), null)
})

test('localStorage import cache respects 7-day TTL and 15-entry LRU eviction without touching study keys', (t) => {
  const { local } = installStorages(t)
  local.setItem('study_stats', '{"totalStudyTime":3600}')

  let now = 1_700_000_000_000
  for (let i = 1; i <= 17; i++) {
    saveCachedImport('bilibili', String(1000 + i), {
      name: `歌单 ${i}`,
      items: [{ title: 'Song', artist: 'A', neteaseId: String(i), cover: '', matchedName: 'Song', matchedArtist: 'A' }],
    }, { now: now + i * 1000 })
  }

  assert.equal(local.getItem('study_stats'), '{"totalStudyTime":3600}')
  assert.equal(getCachedImport('bilibili', '1001', { now: now + 20_000 }), null)
  assert.equal(getCachedImport('bilibili', '1002', { now: now + 20_000 }), null)
  assert.ok(getCachedImport('bilibili', '1003', { now: now + 20_000 }))
  assert.ok(getCachedImport('bilibili', '1017', { now: now + 20_000 }))

  const eightDaysLater = now + 8 * 24 * 60 * 60 * 1000
  assert.equal(getCachedImport('bilibili', '1017', { now: eightDaysLater }), null)
})

test('sessionStorage expires signed direct CDN audio URLs after 10 minutes while retaining templated URLs', async (t) => {
  installStorages(t)
  let songFetchCount = 0
  let clock = 1_700_000_000_000

  const deps = {
    apiBase: 'https://worker.example',
    now: () => clock,
    fetchImpl: async (url) => {
      if (url.includes('/import/spotify')) {
        return new Response(JSON.stringify({
          name: 'Signed URL List',
          tracks: [{ title: 'fill up', artist: 'Seren Azuma', durationMs: 268036 }],
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        match: { id: '1892579771', name: 'fill up', artist: '東雪蓮', cover: 'http://p1.music.126.net/a.jpg', score: 0.7 },
      }), { status: 200 })
    },
    fetchSongByIdImpl: async () => {
      songFetchCount++
      return {
        name: 'fill up',
        artist: '東雪蓮',
        url: `https://m7.music.126.net/signed_${songFetchCount}.mp3`,
        cover: 'https://p1.music.126.net/a.jpg',
        lrc: '',
      }
    },
  }

  const first = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', { deps })
  assert.equal(first.songs[0].url, 'https://m7.music.126.net/signed_1.mp3')
  assert.equal(songFetchCount, 1)

  clock += 5 * 60 * 1000
  const withinTtl = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', { deps })
  assert.equal(withinTtl.songs[0].url, 'https://m7.music.126.net/signed_1.mp3')
  assert.equal(songFetchCount, 1)

  clock += 6 * 60 * 1000
  const afterTtl = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', { deps })
  assert.equal(afterTtl.songs[0].url, 'https://m7.music.126.net/signed_2.mp3')
  assert.equal(songFetchCount, 2)
})

test('AbortSignal mid-import stops remaining track requests and does not write partial cache', async (t) => {
  const { local } = installStorages(t)
  const controller = new AbortController()
  let matchCalls = 0

  const tracks = Array.from({ length: 12 }, (_, i) => ({
    title: `Track ${i}`,
    artist: 'Artist',
    durationMs: 200000,
  }))

  const res = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', {
    signal: controller.signal,
    deps: {
      apiBase: 'https://worker.example',
      fetchImpl: async (url) => {
        if (url.includes('/import/spotify')) {
          return new Response(JSON.stringify({ name: 'Big List', tracks }), { status: 200 })
        }
        matchCalls++
        if (matchCalls === 2) controller.abort()
        return new Response(JSON.stringify({
          match: { id: String(1000 + matchCalls), name: 'Song', artist: 'Artist', cover: '', score: 0.9 },
        }), { status: 200 })
      },
      fetchSongByIdImpl: async () => ({ name: 'Song', artist: 'Artist', url: 'https://example.com/a.mp3', cover: '', lrc: '' }),
    },
  })

  assert.equal(res.error, 'aborted')
  assert.ok(matchCalls < 12)
  assert.equal(local.length, 0)
})

test('readTracks classifies network failures and replaceIdParam respects query param boundaries', async (t) => {
  installStorages(t)

  const netFail = await loadImportedPlaylist('bilibili', '1052622027', {
    deps: {
      apiBase: 'https://worker.example',
      fetchImpl: async () => new Response('OK', { status: 200 }),
      fetchSongByIdImpl: async () => null,
    },
  })
  assert.equal(netFail.error, 'service_unavailable')

  assert.equal(
    replaceIdParam('https://api.example.com/meting/?uid=100&server=netease&type=url&id=100&br=320', '100', '999'),
    'https://api.example.com/meting/?uid=100&server=netease&type=url&id=999&br=320'
  )
})
