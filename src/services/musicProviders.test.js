import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanLyrics, createMusicClient, normalizeSong, providerUrl } from './musicProviders.js'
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
  assert.equal(song.audioSources.length, 3)
  assert.ok(song.audioSources.every(url => new URL(url).searchParams.get('id') === '2080448369'))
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
  assert.deepEqual(calls, ['music.api.yezau.com', 'api.qijieya.cn'])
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
