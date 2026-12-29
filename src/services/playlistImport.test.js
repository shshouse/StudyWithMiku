import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getCachedImport,
  saveCachedImport,
  clearSessionSongs,
  readTracks,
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

test('Bilibili pagination follows hasMore past a filtered empty page', async () => {
  const pages = []
  const result = await readTracks('bilibili', '100000', null, {
    apiBase: 'https://worker.invalid',
    fetchImpl: async url => {
      const page = Number(new URL(url).searchParams.get('pn'))
      pages.push(page)
      return Response.json({ total: 21, hasMore: page === 1, tracks: page === 1 ? [] : [{ title: 'Valid' }] })
    },
  })
  assert.deepEqual(pages, [1, 2])
  assert.deepEqual(result.tracks, [{ title: 'Valid' }])
  assert.equal(result.truncated, false)
})

test('empty Bilibili pages still respect the page limit', async () => {
  let calls = 0
  const result = await readTracks('bilibili', '100000', null, {
    apiBase: 'https://worker.invalid',
    fetchImpl: async () => {
      calls++
      return Response.json({ total: 320, hasMore: true, tracks: [] })
    },
  })
  assert.equal(calls, 15)
  assert.equal(result.truncated, true)
})

test('clearSessionSongs does not delete sibling playlists sharing numeric ID prefix', (t) => {
  const { session } = installStorages(t)
  session.setItem('import_songs_bilibili_1234_2000', '{"songs":[1]}')
  session.setItem('import_songs_bilibili_12345_2000', '{"songs":[2]}')

  clearSessionSongs('bilibili', '1234')

  assert.equal(session.getItem('import_songs_bilibili_1234_2000'), null)
  assert.equal(session.getItem('import_songs_bilibili_12345_2000'), '{"songs":[2]}')
})

test('failed refresh preserves existing working localStorage cache and Bilibili pn>1 error keeps page 1 as partial', async (t) => {
  installStorages(t)
  saveCachedImport('spotify', '676XV7gNciksY7Hdid8AQY', {
    name: 'Previously Cached',
    items: [{ title: 'fill up', artist: 'Seren Azuma', neteaseId: '1892579771', cover: '', matchedName: 'fill up', matchedArtist: '東雪蓮' }],
  })

  const failedRefresh = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', {
    refresh: true,
    deps: {
      apiBase: 'https://worker.example',
      fetchImpl: async () => new Response(JSON.stringify({ error: 'upstream_timeout' }), { status: 504 }),
      fetchSongByIdImpl: async () => null,
    },
  })
  assert.equal(failedRefresh.error, 'service_unavailable')
  assert.equal(getCachedImport('spotify', '676XV7gNciksY7Hdid8AQY')?.name, 'Previously Cached')

  const partialBili = await loadImportedPlaylist('bilibili', '1052622027', {
    deps: {
      apiBase: 'https://worker.example',
      fetchImpl: async (url) => {
        if (url.includes('pn=1')) {
          return new Response(JSON.stringify({
            name: '分页收藏夹',
            total: 40,
            hasMore: true,
            tracks: [{ title: 'Lemon', query: 'Lemon', artistHint: '米津玄師', durationMs: 256000, bvid: 'BV1xx411c7mD' }],
          }), { status: 200 })
        }
        if (url.includes('pn=2')) {
          return new Response(JSON.stringify({ error: 'bili_rate_limited' }), { status: 429 })
        }
        return new Response(JSON.stringify({
          match: { id: '536622304', name: 'Lemon', artist: '米津玄師', cover: '', score: 1 },
        }), { status: 200 })
      },
      fetchSongByIdImpl: async () => ({
        name: 'Lemon',
        artist: '米津玄師',
        url: 'https://api.example.com/meting/?server=netease&type=url&id=536622304',
        cover: '',
        lrc: '',
      }),
    },
  })

  assert.equal(partialBili.matched, 1)
  assert.equal(getCachedImport('bilibili', '1052622027')?.partial, true)
})

for (const failure of ['meting_unavailable', 'aborted']) {
  test(`refresh preserves matches and all cached bitrates when building songs ends with ${failure}`, async t => {
    const { session } = installStorages(t)
    const controller = new AbortController()
    let version = '101'
    const deps = {
      apiBase: 'https://worker.invalid',
      fetchImpl: async url => url.includes('/import/')
        ? Response.json({ name: version, tracks: [{ title: version }] })
        : Response.json({ match: { id: version } }),
      fetchSongByIdImpl: async (_, id) => {
        if (version === '202') {
          if (failure === 'meting_unavailable') return null
          controller.abort()
        }
        return { name: id, url: `https://mock.invalid/?type=url&id=${id}` }
      },
    }
    const load = options => loadImportedPlaylist('spotify', 'test', { deps, ...options })
    const original = await load()
    await load({ bitrate: '320' })
    assert.equal(session.length, 2)
    version = '202'
    const result = await load({ refresh: true, signal: controller.signal })
    assert.equal(result.error, failure)
    assert.equal(getCachedImport('spotify', 'test').items[0].neteaseId, '101')
    assert.equal(session.length, 2)
    assert.deepEqual(await load(), original)
    version = '303'
    assert.equal((await load({ refresh: true })).songs[0].name, '303')
    assert.equal(session.length, 1)
    assert.equal((await load({ bitrate: '320' })).songs[0].name, '303')
  })
}

test('syncTracks fetches fresh track list with refresh=1 & no-store, reuses matched tracks, and rebuilds session songs when playlist grows', async (t) => {
  installStorages(t)
  let remoteTracks = [{ title: 'fill up', artist: 'Seren Azuma', durationMs: 268036 }]
  const importUrls = []
  const importCacheModes = []
  const matchedQueries = []

  const deps = {
    apiBase: 'https://worker.example',
    fetchImpl: async (url, init = {}) => {
      if (url.includes('/import/spotify')) {
        importUrls.push(url)
        importCacheModes.push(init.cache || '')
        return new Response(JSON.stringify({
          name: '我的 #2 歌单',
          tracks: remoteTracks,
        }), { status: 200 })
      }
      const u = new URL(url)
      const q = u.searchParams.get('q')
      matchedQueries.push(q)
      const id = q === 'fill up' ? '1892579771' : '526464293'
      return new Response(JSON.stringify({
        match: { id, name: q, artist: 'Artist', cover: '', score: 0.9 },
      }), { status: 200 })
    },
    fetchSongByIdImpl: async (_server, id) => ({
      name: `Song-${id}`,
      artist: 'Artist',
      url: `https://api.example.com/meting/?server=netease&type=url&id=${id}`,
      cover: '',
      lrc: '',
    }),
  }

  const first = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', { syncTracks: true, deps })
  assert.equal(first.songs.length, 1)
  assert.deepEqual(matchedQueries, ['fill up'])

  remoteTracks = [
    { title: 'fill up', artist: 'Seren Azuma', durationMs: 268036 },
    { title: 'snowy morning', artist: "Snail's House", durationMs: 89348 },
  ]
  const second = await loadImportedPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', { syncTracks: true, deps })

  assert.equal(importUrls.at(-1).includes('refresh=1'), true)
  assert.equal(importCacheModes.at(-1), 'no-store')
  assert.deepEqual(matchedQueries, ['fill up', 'snowy morning'])
  assert.equal(second.songs.length, 2)
  assert.equal(second.matched, 2)
})
