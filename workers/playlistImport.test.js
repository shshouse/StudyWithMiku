import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSpotifyEmbed,
  cleanBiliTitle,
  extractBiliMetaCandidates,
  scoreNeteaseCandidate,
  pickBestMatch,
  isPlaylistImportPath,
  handlePlaylistImportRequest,
} from './playlist-import.js'

const ORIGIN = 'https://study.mikumod.com'

const createMemoryCache = () => {
  const store = new Map()
  return {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url
      const hit = store.get(key)
      return hit ? hit.clone() : undefined
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url
      store.set(key, res.clone())
    },
  }
}

test('parseSpotifyEmbed extracts playlist name, track list, and truncation flag', () => {
  const payload = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: 'Study Beats',
              trackList: [
                { title: 'Lemon', subtitle: 'Kenshi Yonezu', duration: 256000 },
                { title: 'Melt', subtitle: 'ryo, Hatsune Miku', duration: 258000 },
                { title: '', subtitle: 'Invalid' },
              ],
            },
          },
        },
      },
    },
  }
  const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></body></html>`
  const parsed = parseSpotifyEmbed(html)
  assert.deepEqual(parsed, {
    name: 'Study Beats',
    tracks: [
      { title: 'Lemon', artist: 'Kenshi Yonezu', durationMs: 256000 },
      { title: 'Melt', artist: 'ryo, Hatsune Miku', durationMs: 258000 },
    ],
    truncated: false,
  })
  assert.equal(parseSpotifyEmbed('<html>no script</html>'), null)
})

test('cleanBiliTitle extracts song title and preserves explicit artist outside book quotes', () => {
  const q1 = cleanBiliTitle('【初音ミク】『メルト』MV')
  assert.equal(q1.query, 'メルト')
  assert.equal(q1.artistHint, '')

  const q2 = cleanBiliTitle('米津玄師 - Lemon')
  assert.equal(q2.artistHint, '米津玄師')
  assert.equal(q2.query, 'Lemon')

  const q3 = cleanBiliTitle('【官方MV】YOASOBI - 夜に駆ける (Official Video)')
  assert.equal(q3.artistHint, 'YOASOBI')
  assert.equal(q3.query, '夜に駆ける')

  const q4 = cleanBiliTitle('【纯音乐】')
  assert.equal(q4.query, '纯音乐')

  const q5 = cleanBiliTitle('[東方] Naive Face (Native Faith) by tanigon | Touhou Jazz Piano Transcription')
  assert.equal(q5.query, 'Naive Face (Native Faith)')
  assert.equal(q5.artistHint, 'tanigon')

  const q6 = cleanBiliTitle('4K【迈克尔·杰克逊】Beat It')
  assert.equal(q6.query, 'Beat It')

  const q7 = cleanBiliTitle('米津玄師 - 《Lemon》')
  assert.equal(q7.query, 'Lemon')
  assert.equal(q7.artistHint, '米津玄師')

  const q8 = cleanBiliTitle('《Lemon》 - 米津玄師')
  assert.equal(q8.query, 'Lemon')
  assert.equal(q8.artistHint, '米津玄師')
})

test('scoreNeteaseCandidate and pickBestMatch rank candidates properly', () => {
  const candidates = [
    {
      id: 1001,
      name: 'Lemon (Cover)',
      ar: [{ name: 'Someone Else' }],
      al: { picUrl: 'https://p1.music.126.net/a.jpg' },
      dt: 200000,
    },
    {
      id: 536622304,
      name: 'Lemon',
      ar: [{ name: '米津玄師' }],
      al: { picUrl: 'https://p1.music.126.net/lemon.jpg' },
      dt: 256000,
    },
  ]

  assert.equal(
    scoreNeteaseCandidate({ title: 'Lemon', artist: '米津玄師', durationMs: 255000 }, candidates[1]),
    1
  )

  const best = pickBestMatch({ title: 'Lemon', artist: '米津玄師', durationMs: 255000 }, candidates)
  assert.deepEqual(best, {
    id: '536622304',
    name: 'Lemon',
    artist: '米津玄師',
    cover: 'https://p1.music.126.net/lemon.jpg',
    score: 1,
  })

  assert.equal(
    pickBestMatch({ title: 'Completely Unrelated Song', artist: 'Nobody', durationMs: 120000 }, candidates),
    null
  )
})

test('pickBestMatch rejects short-substring, wrong-artist, and huge-duration false positives', () => {
  assert.equal(
    pickBestMatch(
      { title: '新手可爱豪斯', artist: '', durationMs: 150000 },
      [{ id: 22740145, name: '可爱', ar: [{ name: '杨丞琳' }], al: { picUrl: '' }, dt: 220000 }]
    ),
    null
  )

  assert.equal(
    pickBestMatch(
      { title: 'Umbrella Piano Cover', artist: "Snail's House", durationMs: 200000 },
      [{ id: 2755533409, name: 'Umbrella (Instrumental Cover)', ar: [{ name: 'Sonny Ray Piano' }], al: { picUrl: '' }, dt: 200000 }]
    ),
    null
  )

  assert.equal(
    pickBestMatch(
      { title: '启程', artist: '', durationMs: 35000 },
      [{ id: 376100, name: '启程', ar: [{ name: '水木年华' }], al: { picUrl: '' }, dt: 245000 }]
    ),
    null
  )
})

test('pickBestMatch prefers playable free candidate over VIP duplicate and skips st=-200', () => {
  const preferred = pickBestMatch(
    { title: 'Lullaby', artist: "Snail's House", durationMs: 210000 },
    [
      { id: 485347101, name: 'Lullaby', ar: [{ name: "Snail's House" }], al: { picUrl: '' }, dt: 210000, fee: 1, privilege: { st: -1, pl: 0 } },
      { id: 465530020, name: 'Lullaby', ar: [{ name: "Snail's House" }], al: { picUrl: '' }, dt: 200000, fee: 0, privilege: { st: 0, pl: 320000 } },
    ]
  )
  assert.equal(preferred?.id, '465530020')

  const keepsVipWhenNoExactFreeDuplicate = pickBestMatch(
    { title: 'Stop The Wedding!', artist: 'Ashe', durationMs: 210000 },
    [
      { id: 3416345399, name: 'Stop The Wedding!', ar: [{ name: 'Ashe' }], al: { picUrl: '' }, dt: 210000, fee: 1, privilege: { st: 0, pl: 0 } },
      { id: 999999999, name: 'Stop The Wedding! (Piano Cover)', ar: [{ name: 'Ashe' }], al: { picUrl: '' }, dt: 210000, fee: 0, privilege: { st: 0, pl: 320000 } },
    ]
  )
  assert.equal(keepsVipWhenNoExactFreeDuplicate?.id, '3416345399')

  const skipsGray = pickBestMatch(
    { title: 'MIKU休息了 这是P主做的曲子', artist: '', durationMs: 180000 },
    [{ id: 2134588181, name: 'MIKU休息了 这是P主做的曲子', ar: [{ name: '和未來一起喝茶' }], al: { picUrl: '' }, dt: 180000, fee: 0, privilege: { st: -200, pl: 0 } }]
  )
  assert.equal(skipsGray, null)
})

test('extractBiliMetaCandidates extracts official BGM tags and desc lines while ignoring generic tags', () => {
  const res = extractBiliMetaCandidates({
    View: {
      desc: '日常剪辑\nBGM：YOASOBI - 夜に駆ける\n欢迎三连',
    },
    Tags: [
      { tag_name: '音乐', tag_type: 'old_channel', music_id: '' },
      { tag_name: '发现《Lemon》- 米津玄師', tag_type: 'bgm', music_id: 'MA123' },
    ],
  })
  assert.deepEqual(res, [
    { query: 'Lemon', artistHint: '米津玄師' },
    { query: '夜に駆ける', artistHint: 'YOASOBI' },
  ])
})

test('handlePlaylistImportRequest rejects disallowed origins before calling upstream', async () => {
  let upstreamCalls = 0
  const req = new Request('https://worker.example/import/spotify?id=676XV7gNciksY7Hdid8AQY', {
    headers: { Origin: 'https://evil.example' },
  })
  const res = await handlePlaylistImportRequest(req, {}, null, {
    fetchImpl: async () => { upstreamCalls++; return new Response('') },
  })
  assert.equal(res.status, 403)
  assert.equal(upstreamCalls, 0)
})

test('handlePlaylistImportRequest surfaces NetEase risk-control code -460 as 429 instead of fake null match and skips edge cache', async () => {
  const cache = createMemoryCache()
  const req = new Request('https://worker.example/match/netease?q=Lemon&artist=%E7%B1%B3%E6%B4%A5%E7%8E%84%E5%B8%AB', {
    headers: { Origin: ORIGIN },
  })
  const res = await handlePlaylistImportRequest(req, {}, null, {
    cache,
    fetchImpl: async () => new Response(JSON.stringify({ code: -460, message: 'Cheating' }), { status: 200 }),
  })
  assert.equal(res.status, 429)
  const body = await res.json()
  assert.equal(body.error, 'netease_rate_limited')
  assert.equal(cache.store.size, 0)
})

test('handlePlaylistImportRequest matches reversed "Song - Artist" Bilibili queries and caches across allowed origins', async () => {
  const cache = createMemoryCache()
  let upstreamCalls = 0
  const fetchImpl = async () => {
    upstreamCalls++
    return new Response(JSON.stringify({
      code: 200,
      result: {
        songs: [
          { id: 536622304, name: 'Lemon', ar: [{ name: '米津玄師' }], al: { picUrl: 'https://p1.music.126.net/lemon.jpg' }, dt: 256000, fee: 0, privilege: { st: 0, pl: 320000 } },
        ],
      },
    }), { status: 200 })
  }

  const url = 'https://worker.example/match/netease?q=%E7%B1%B3%E6%B4%A5%E7%8E%84%E5%B8%AB&artist=Lemon&duration=256000'
  const res1 = await handlePlaylistImportRequest(
    new Request(url, { headers: { Origin: ORIGIN } }),
    { ALLOWED_ORIGINS: 'http://localhost:5173' },
    null,
    { cache, fetchImpl }
  )
  assert.equal(res1.status, 200)
  const body1 = await res1.json()
  assert.equal(body1.match?.id, '536622304')
  assert.equal(upstreamCalls, 1)

  const res2 = await handlePlaylistImportRequest(
    new Request(url, { headers: { Origin: 'http://localhost:5173' } }),
    { ALLOWED_ORIGINS: 'http://localhost:5173' },
    null,
    { cache, fetchImpl }
  )
  assert.equal(res2.status, 200)
  assert.equal(res2.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173')
  const body2 = await res2.json()
  assert.equal(body2.match?.id, '536622304')
  assert.equal(upstreamCalls, 1)
})

test('handlePlaylistImportRequest rejects oversized Spotify HTML above byte limit with 502', async () => {
  const hugeHtml = 'a'.repeat(1_600_000)
  const req = new Request('https://worker.example/import/spotify?id=676XV7gNciksY7Hdid8AQY', {
    headers: { Origin: ORIGIN },
  })
  const res = await handlePlaylistImportRequest(req, {}, null, {
    fetchImpl: async () => new Response(hugeHtml, { status: 200 }),
  })
  assert.equal(res.status, 502)
  const body = await res.json()
  assert.equal(body.error, 'response_too_large')
  assert.equal(isPlaylistImportPath('/import/spotify'), true)
  assert.equal(isPlaylistImportPath('/ws'), false)
})

test('handlePlaylistImportRequest canonicalizes /match/netease cache key params and rejects missing NetEase code', async () => {
  const cache = createMemoryCache()
  let calls = 0
  const fetchImpl = async () => {
    calls++
    return new Response(JSON.stringify({
      code: 200,
      result: {
        songs: [{ id: 536622304, name: 'Lemon', ar: [{ name: '米津玄師' }], al: { picUrl: '' }, dt: 256000, fee: 0, privilege: { st: 0, pl: 320000 } }],
      },
    }), { status: 200 })
  }

  const res1 = await handlePlaylistImportRequest(
    new Request('https://worker.example/match/netease?q=%20Lemon%20&duration=0&bvid=not_a_bvid', { headers: { Origin: ORIGIN } }),
    {},
    null,
    { cache, fetchImpl }
  )
  assert.equal(res1.status, 200)
  assert.equal(calls, 1)

  const res2 = await handlePlaylistImportRequest(
    new Request('https://worker.example/match/netease?q=Lemon', { headers: { Origin: ORIGIN } }),
    {},
    null,
    { cache, fetchImpl }
  )
  assert.equal(res2.status, 200)
  assert.equal(calls, 1)

  const malformed = await handlePlaylistImportRequest(
    new Request('https://worker.example/match/netease?q=MalformedResp', { headers: { Origin: ORIGIN } }),
    {},
    null,
    { cache, fetchImpl: async () => new Response(JSON.stringify({}), { status: 200 }) }
  )
  assert.equal(malformed.status, 502)
})

test('handlePlaylistImportRequest allows refresh=1 after cooldown to bypass and overwrite playlist edge cache', async () => {
  const cache = createMemoryCache()
  let clock = 1_700_000_000_000
  let version = 1

  const makeSpotifyHtml = (tracks) => {
    const payload = { props: { pageProps: { state: { data: { entity: { name: '我的 #2 歌单', trackList: tracks } } } } } }
    return `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></body></html>`
  }

  let upstreamCalls = 0
  const fetchImpl = async () => {
    upstreamCalls++
    const tracks = version === 1
      ? [{ title: 'fill up', subtitle: 'Seren Azuma', duration: 268036 }]
      : [
          { title: 'fill up', subtitle: 'Seren Azuma', duration: 268036 },
          { title: 'snowy morning', subtitle: "Snail's House", duration: 89348 },
        ]
    return new Response(makeSpotifyHtml(tracks), { status: 200 })
  }

  const baseReq = () => new Request('https://worker.example/import/spotify?id=676XV7gNciksY7Hdid8AQY', {
    headers: { Origin: ORIGIN },
  })
  const refreshReq = () => new Request('https://worker.example/import/spotify?id=676XV7gNciksY7Hdid8AQY&refresh=1', {
    headers: { Origin: ORIGIN },
  })

  const r1 = await handlePlaylistImportRequest(baseReq(), {}, null, { cache, fetchImpl, now: () => clock })
  assert.equal((await r1.json()).tracks.length, 1)
  assert.equal(upstreamCalls, 1)

  version = 2
  clock += 1000
  const throttled = await handlePlaylistImportRequest(refreshReq(), {}, null, { cache, fetchImpl, now: () => clock })
  assert.equal((await throttled.json()).tracks.length, 1)
  assert.equal(upstreamCalls, 1)

  clock += 5000
  const refreshed = await handlePlaylistImportRequest(refreshReq(), {}, null, { cache, fetchImpl, now: () => clock })
  assert.equal(refreshed.headers.get('Cache-Control'), 'no-store')
  assert.equal(refreshed.headers.get('X-Cached-At'), null)
  assert.equal((await refreshed.json()).tracks.length, 2)
  assert.equal(upstreamCalls, 2)

  const r2 = await handlePlaylistImportRequest(baseReq(), {}, null, { cache, fetchImpl, now: () => clock })
  assert.equal((await r2.json()).tracks.length, 2)
  assert.equal(upstreamCalls, 2)
})
