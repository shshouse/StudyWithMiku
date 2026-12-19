import test from 'node:test'
import assert from 'node:assert/strict'
import { MUSIC_PROVIDERS, cleanLyrics, createMusicClient, normalizeSong, providerUrl, resolveAudioUrl } from './musicProviders.js'
import { getCoverApi } from './meting.js'

const response = data => ({ ok: true, text: async () => typeof data === 'string' ? data : JSON.stringify(data) })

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

test('lyric fallback ignores HTML and caches successful timed lyrics', async () => {
  const calls = []
  const client = createMusicClient({ fetchImpl: async url => {
    calls.push(new URL(url).hostname)
    return response(calls.length === 1 ? { lrc: { lyric: '<html>error</html>' } } : '<b>PHP warning</b>\n[00:01.00]hello\n[00:02.00]<img src=x onerror=bad>world')
  } })
  assert.equal(await client.fetchLyrics('netease', '2'), '[00:01.00]hello\n[00:02.00]world')
  assert.equal(await client.fetchLyrics('netease', '2'), '[00:01.00]hello\n[00:02.00]world')
  assert.deepEqual(calls, ['api.paugram.com', 'music.api.yezau.com', 'api.qijieya.cn'])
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
