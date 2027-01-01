import test from 'node:test'
import assert from 'node:assert/strict'
import { MUSIC_PROVIDERS, cleanLyrics, createMusicClient, mediaUrls, normalizeSong, providerUrl, resolveAudioUrl } from './musicProviders.js'
import { fetchPlaylist, getCoverApi } from './meting.js'

const response = data => ({ ok: true, text: async () => typeof data === 'string' ? data : JSON.stringify(data) })

function mockResponses(...bodies) {
  const calls = []
  const client = createMusicClient({ fetchImpl: async url => {
    calls.push(new URL(url).hostname)
    return response(bodies.shift())
  } })
  return { client, calls }
}

test('search retries malformed results but keeps good rows and counts only valid songs toward the limit', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ id: i + 1, name: 'ok', artists: [null, {}, { name: 'artist' }] }))
  const { client, calls } = mockResponses(
    { result: { songs: [{ name: 'missing' }, { name: 'bad', id: {} }, { name: '   ', id: 1 }] } },
    { code: 500, data: { list: [] } },
    [null, { name: 'bad', id: ' ' }, ...rows],
  )
  const songs = await client.searchSongs('test')
  assert.deepEqual(calls, ['music.api.yezau.com', 'api.hk0.cc', 'open.motues.top'])
  assert.equal(songs.length, 20)
  assert.equal(songs[0].artist, 'artist')
  assert.equal(songs[19].sourceId, '20')
})

test('valid empty searches stop immediately; exhausted malformed searches reject', async () => {
  for (const result of [{ songs: [] }, { songCount: 0 }]) {
    const { client, calls } = mockResponses({ code: 200, result })
    assert.deepEqual(await client.searchSongs('test'), [])
    assert.deepEqual(calls, ['music.api.yezau.com'])
  }
  const { client, calls } = mockResponses([{ name: 'missing' }], { data: { list: [{ id: 1, name: {} }] } })
  await assert.rejects(client.searchSongs('test', '320', undefined, 'tencent'), /Invalid search/)
  assert.deepEqual(calls, ['api.qijieya.cn', 'api.hk0.cc'])
})

test('search metadata never supplies audio or lyric providers', async () => {
  const calls = []
  const client = createMusicClient({ fetchImpl: async url => {
    calls.push(url)
    return response({ result: { songs: [{ id: 2080448369, name: 'みちしるべ', url: 'https://trial.example/45.mp3', lrc: 'https://wrong/lyric', artists: [{ name: '茅原実里' }], duration: 288546 }] } })
  } })
  const [song] = await client.searchSongs('みちしるべ', '320', undefined, 'netease')
  assert.equal(new URL(calls[0]).hostname, 'music.api.yezau.com')
  assert.equal(new URL(song.url).hostname, 'api.qijieya.cn')
  assert.equal(song.duration, 288.546)
  assert.equal(song.lrc, '')
  assert.equal(song.audioSources.length, 6)
  assert.deepEqual(song.audioSources.map(url => new URL(url).hostname), [
    'api.qijieya.cn', 'api.hk0.cc', 'open.motues.top', 'api.byfuns.top', 'api.moeyao.cn', 'api.injahow.cn',
  ])
  assert.equal(new URL(song.audioSources[1]).searchParams.get('ids'), '2080448369')
})

test('playlist fails over in fixed order and reconstructs media providers', async () => {
  const calls = []
  const client = createMusicClient({ fetchImpl: async url => {
    calls.push(new URL(url).hostname)
    if (calls.length === 1) throw new Error('offline')
    return response({ playlist: { tracks: [{ id: 2, name: 'track', dt: 220000, ar: [{ name: 'artist' }], al: { picUrl: 'https://p2.music.126.net/cover.jpg' } }] } })
  } })
  const [song] = await client.fetchPlaylist('netease', '12345', '2000')
  assert.deepEqual(calls, ['api.qijieya.cn', 'music.api.yezau.com'])
  assert.equal(new URL(song.url).hostname, 'api.qijieya.cn')
  assert.equal(new URL(song.url).searchParams.get('br'), '2000')
})

test('playlist retries invalid rows, API errors and empty lists; legacy links supply scoped IDs only', async () => {
  const { client, calls } = mockResponses(
    [{ name: 'cdn', url: 'https://old.example/a.mp3?id=42' }, { name: 'wrong', url: '?server=tencent&type=url&id=42' }],
    { code: 403, playlist: { tracks: [{ id: 3, name: 'stale' }] } },
    [], '<html>bad</html>',
    [null, { name: 'no ID', url: '?type=pic&id=42' }, {
      title: 'legacy', url: 'https://old.example/?server=netease&type=url&id=8&auth=old',
      pic: 'https://old.example/?type=pic&id=99', lrc: 'https://old.example/?type=lrc&id=8',
    }],
  )
  const songs = await client.fetchPlaylist('netease', '1')
  assert.deepEqual(calls, ['api.qijieya.cn', 'music.api.yezau.com', 'api.moeyao.cn', 'api.injahow.cn', 'open.motues.top'])
  assert.deepEqual(songs.map(s => s.sourceId), ['8'])
  assert.equal(songs[0].lrc, '')
  assert.deepEqual(songs[0].audioSources, mediaUrls('audio', 'netease', '8'))
  assert.deepEqual(songs[0].coverSources, mediaUrls('cover', 'netease', '99'))
})

test('song, album and picture IDs stay scoped to the selected platform', () => {
  const row = { id: '42', name: 'test', artist: 'artist', songMid: 'qqTrack', album: { mid: 'qqAlbum', picId_str: '1234567890123456789' } }
  const qq = normalizeSong(row, 'tencent')
  assert.equal(qq.sourceId, 'qqTrack')
  assert.deepEqual(qq.coverSources, ['qijieya', 'injahow'].map(p => providerUrl(p, 'cover', 'tencent', 'qqAlbum')))
  const netease = normalizeSong({ ...row, cover: 'http://cdn.example/cover.png' }, 'netease')
  const mirrors = ['qijieya', 'injahow'].map(p => providerUrl(p, 'cover', 'netease', row.album.picId_str))
  assert.equal(netease.sourceId, '42')
  assert.deepEqual(mediaUrls('cover', 'netease', row.album.picId_str), mirrors)
  assert.deepEqual(netease.coverSources, ['https://cdn.example/cover.png', ...mirrors])
  assert.deepEqual(mediaUrls('cover', 'netease', 'https://cdn.example/cover.png'), ['https://cdn.example/cover.png'])
  assert.deepEqual(mediaUrls('cover', 'tencent', '?server=netease&type=pic&id=8'), [])
  assert.deepEqual(normalizeSong({ id: 1, name: 'no art' }, 'netease').coverSources, [])
})

test('lyric fallback ignores HTML and caches successful timed lyrics', async () => {
  const { client, calls } = mockResponses(
    { lyric: '<html>error</html>' }, { lrc: { lyric: '[ti:metadata]' } },
    '<b>PHP warning</b>\n[00:01.00]hello\n[00:02.00]<img src=x onerror=bad>world',
  )
  assert.equal(await client.fetchLyrics('netease', '2'), '[00:01.00]hello\n[00:02.00]world')
  assert.equal(await client.fetchLyrics('netease', '2'), '[00:01.00]hello\n[00:02.00]world')
  assert.deepEqual(calls, ['api.paugram.com', 'music.api.yezau.com', 'api.qijieya.cn'])
})

test('lyrics require a complete timestamp and content, not metadata, error payloads or empty tags', async () => {
  const { client, calls } = mockResponses(
    { lyric: '[ti:demo [00:01]]' }, { lrc: { lyric: '[00:00.50]<b></b>' } },
    '[00:01broken\n[00:80]invalid', { code: 500, data: { lyric: '[00:01]error' } },
    { lyric: '[00:01][00:02.00]ok', tlyric: '[00:01]translation' },
    '[00:01]other platform',
  )
  assert.equal(await client.fetchLyrics('netease', '1'), '[00:01][00:02.00]ok\n[00:01]translation')
  assert.equal(await client.fetchLyrics('tencent', '1'), '[00:01]other platform')
  assert.deepEqual(calls, ['api.paugram.com', 'music.api.yezau.com', 'api.qijieya.cn', 'api.hk0.cc', 'open.motues.top', 'api.qijieya.cn'])
})

test('abort interrupts an uncooperative body read and prevents fallback or stale lyric caching', async () => {
  const controller = new AbortController()
  let finish
  let calls = 0
  const client = createMusicClient({ fetchImpl: async () => {
    if (++calls > 1) return response({ lyric: '[00:02]fresh' })
    return { ok: true, text: () => new Promise(resolve => {
      finish = () => resolve(JSON.stringify({ lyric: '[00:01]stale' }))
      queueMicrotask(() => controller.abort())
    }) }
  } })
  const options = { signal: controller.signal }
  await assert.rejects(client.fetchLyrics('netease', '1', options), { name: 'AbortError' })
  assert.equal(calls, 1)
  finish()
  assert.equal(await client.fetchLyrics('netease', '1'), '[00:02]fresh')
  await assert.rejects(client.fetchLyrics('netease', '1', options), { name: 'AbortError' })
  await assert.rejects(client.searchSongs('test', '320', controller.signal), { name: 'AbortError' })
  assert.equal(calls, 2)
})

test('external abort stops the provider chain immediately', async () => {
  const controller = new AbortController()
  let calls = 0
  const client = createMusicClient({ fetchImpl: async () => {
    calls++
    controller.abort()
    throw new DOMException('Aborted', 'AbortError')
  } })
  await assert.rejects(client.fetchPlaylist('netease', '123', '320', controller.signal))
  assert.equal(calls, 1)
})

test('timeout covers stalled response body and falls back', async () => {
  const client = createMusicClient({ timeoutMs: 5, fetchImpl: async (url, { signal }) => {
    if (new URL(url).hostname === 'api.qijieya.cn') return { ok: true, text: () => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) }
    return response({ playlist: { tracks: [{ id: 1, name: 'ok' }] } })
  } })
  assert.equal((await client.fetchPlaylist('netease', '1'))[0].name, 'ok')
})

test('Tencent identity prefers mid and album art uses its own ID', () => {
  const song = normalizeSong({ id: 999, mid: 'qqMid', name: 'song', pic: 'https://old.example/?type=pic&id=albumMid' }, 'tencent')
  assert.equal(song.sourceId, 'qqMid')
  assert.equal(new URL(song.cover).searchParams.get('id'), 'albumMid')
  assert.equal(new URL(song.url).searchParams.get('server'), 'tencent')
  assert.match(getCoverApi(), /^https:\/\/api\.qijieya\.cn\/meting\//)
  assert.match(providerUrl('yezau', 'detail', 'netease', '123'), /ids=123/)
  assert.equal(cleanLyrics('<b>bad</b>\n[00:03.00]ok'), '[00:03.00]ok')
})

test('playlist adapter forwards the caller signal and stops before visiting any backup', async t => {
  const controller = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    controller.abort()
    assert.equal(signal.aborted, true)
    return response([{ id: 1, name: 'obsolete' }])
  })
  assert.deepEqual(await fetchPlaylist('netease', '12345', '320', { signal: controller.signal }), [])
  assert.equal(fetch.mock.callCount(), 1)
})

test('failed QQ playlist metadata does not switch the selected audio or lyric provider', async () => {
  const { client, calls } = mockResponses([], [{ name: 'test', mid: 'qq123', url: 'https://ignored.invalid/old' }], '[00:00]fixture')
  const [song] = await client.fetchPlaylist('tencent', '12345', '320')
  assert.equal(song.sourceId, 'qq123')
  assert.equal(new URL(song.url).hostname, 'api.qijieya.cn')
  assert.equal(await client.fetchLyrics(song.source, song.sourceId), '[00:00]fixture')
  assert.deepEqual(calls, ['api.qijieya.cn', 'api.moeyao.cn', 'api.qijieya.cn'])
})

test('playlist requests do not depend on AbortSignal.timeout', async () => {
  const original = AbortSignal.timeout
  Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true })
  try {
    const client = createMusicClient({
      fetchImpl: async () => response([{ id: '1', name: 'song', artist: 'artist' }]),
    })
    const songs = await client.fetchPlaylist('netease', '17543418420', '320')
    assert.equal(songs.length, 1)
    assert.equal(songs[0].sourceId, '1')
  } finally {
    Object.defineProperty(AbortSignal, 'timeout', { value: original, configurable: true })
  }
})

test('new full-length providers are ordered by capability', () => {
  assert.deepEqual(MUSIC_PROVIDERS.audio.netease.slice(0, 4), ['qijieya', 'hk0', 'motues', 'byfuns'])
  assert.deepEqual(MUSIC_PROVIDERS.audio.tencent.slice(0, 3), ['qijieya', 'hk0', 'motues'])
  assert.deepEqual(MUSIC_PROVIDERS.search.netease, ['yezau', 'hk0', 'motues'])
  assert.deepEqual(MUSIC_PROVIDERS.lyric.tencent.slice(0, 3), ['qijieya', 'hk0', 'motues'])
  assert.ok(!MUSIC_PROVIDERS.audio.tencent.includes('byfuns'))

  const hk0 = new URL(providerUrl('hk0', 'audio', 'netease', '2080448369', '2000'))
  assert.equal(hk0.searchParams.get('type'), 'url')
  assert.equal(hk0.searchParams.get('level'), 'lossless')
  assert.equal(hk0.searchParams.get('ids'), '2080448369')
  const hk0qq = new URL(providerUrl('hk0', 'audio', 'tencent', '000gic3D2Dkrqb', '320'))
  assert.equal(hk0qq.searchParams.get('platform'), 'qq')
  assert.equal(hk0qq.searchParams.get('quality'), 'exhigh')
  const motues = new URL(providerUrl('motues', 'audio', 'netease', '2080448369', '2000'))
  assert.equal(motues.searchParams.get('br'), '2000')
  const byfuns = new URL(providerUrl('byfuns', 'audio', 'netease', '2080448369', '320'))
  assert.equal(byfuns.searchParams.get('level'), 'exhigh')
})

test('JSON audio providers resolve to direct URLs and reject previews', async () => {
  const hk0 = providerUrl('hk0', 'audio', 'netease', '2080448369', '320')
  let calls = 0
  const full = await resolveAudioUrl(hk0, { fetchImpl: async () => {
    calls++
    return response({ code: 200, data: { url: 'http://m701.music.126.net/full.mp3', isPreview: false } })
  } })
  assert.equal(full, 'https://m701.music.126.net/full.mp3')
  assert.equal(calls, 1)
  assert.equal(await resolveAudioUrl(hk0, { fetchImpl: async () => response({ data: { url: 'http://x/preview.mp3', isPreview: true } }) }), '')

  const motues = providerUrl('motues', 'audio', 'netease', '2080448369', '320')
  assert.equal(await resolveAudioUrl(motues, { fetchImpl: async () => response({ url: 'http://m704.music.126.net/full.mp3', size: 1, br: 320 }) }), 'https://m704.music.126.net/full.mp3')

  const byfuns = providerUrl('byfuns', 'audio', 'netease', '2080448369', '320')
  assert.equal(await resolveAudioUrl(byfuns, { fetchImpl: async () => response('http://m801.music.126.net/full.flac') }), 'https://m801.music.126.net/full.flac')

  const legacy = 'https://api.qijieya.cn/meting/?server=netease&type=url&id=1&br=320'
  assert.equal(resolveAudioUrl(legacy), legacy)
})

test('hk0 and motues lyric shapes fall through until timed lyrics appear', async () => {
  const calls = []
  const client = createMusicClient({ fetchImpl: async url => {
    calls.push(new URL(url).hostname)
    if (calls.length <= 3) return response({})
    return response({ code: 200, data: { lrc: '[00:01.00]hk0 lyric' } })
  } })
  assert.equal(await client.fetchLyrics('netease', '2'), '[00:01.00]hk0 lyric')
  assert.deepEqual(calls, ['api.paugram.com', 'music.api.yezau.com', 'api.qijieya.cn', 'api.hk0.cc'])

  const tencent = createMusicClient({ fetchImpl: async url => {
    const host = new URL(url).hostname
    if (host === 'api.qijieya.cn') return response({})
    if (host === 'api.hk0.cc') return response({ code: 200, data: {} })
    return response({ lyric: '[00:02.00]motues lyric' })
  } })
  assert.equal(await tencent.fetchLyrics('tencent', '2'), '[00:02.00]motues lyric')
})

test('hk0 and motues search rows normalize into playable songs', async () => {
  const client = createMusicClient({ fetchImpl: async url => {
    const host = new URL(url).hostname
    if (host === 'music.api.yezau.com') throw new Error('offline')
    return response([{ id: 1, name: 'motues song', artist: ['artist'], pic_id: '2' }])
  } })
  const [motues] = await client.searchSongs('x', '320', undefined, 'netease')
  assert.equal(motues.name, 'motues song')
  assert.equal(motues.sourceId, '1')
  assert.equal(new URL(motues.url).hostname, 'api.qijieya.cn')

  const hk0 = createMusicClient({ fetchImpl: async url => {
    const host = new URL(url).hostname
    if (host === 'music.api.yezau.com' || host === 'open.motues.top') throw new Error('offline')
    return response({ code: 200, data: { list: [{ id: '3', name: 'hk0 song', artist: 'artist', cover: 'https://p1.music.126.net/c.jpg', duration: 200 }] } })
  } })
  const [song] = await hk0.searchSongs('x', '320', undefined, 'netease')
  assert.equal(song.sourceId, '3')
  assert.equal(song.cover, 'https://p1.music.126.net/c.jpg')
})
