import test from 'node:test'
import assert from 'node:assert/strict'
import { localSongsData } from '../data/localSongs.js'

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

const local = createMockStorage()
const session = createMockStorage()
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true, writable: true })
Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true, writable: true })

const { saveCachedImport, getCachedImport } = await import('../services/playlistImport.js')
const { useMusic } = await import('./useMusic.js')

test('removeCustomPlaylist clears imported playlist caches and setBitrate returns load Promise', async () => {
  const music = useMusic()
  saveCachedImport('spotify', '676XV7gNciksY7Hdid8AQY', {
    name: '我的 #2 歌单',
    items: [{ title: 'fill up', artist: 'Seren Azuma', neteaseId: '1892579771', cover: '', matchedName: 'fill up', matchedArtist: '東雪蓮' }],
  })
  music.addCustomPlaylist('spotify', '676XV7gNciksY7Hdid8AQY', '我的 #2 歌单')
  assert.ok(getCachedImport('spotify', '676XV7gNciksY7Hdid8AQY'))

  music.removeCustomPlaylist('spotify', '676XV7gNciksY7Hdid8AQY')
  assert.equal(getCachedImport('spotify', '676XV7gNciksY7Hdid8AQY'), null)

  await music.applyCustomPlaylist('local', 'special_music')
  const bitratePromise = music.setBitrate('320')
  assert.equal(typeof bitratePromise?.then, 'function')
  assert.equal(await bitratePromise, true)
})

test('bilibili platform is hidden from selectable PLATFORMS while netease, tencent, and spotify remain available', () => {
  const music = useMusic()
  assert.deepEqual(music.PLATFORMS.map(p => p.value), ['netease', 'tencent', 'spotify'])
})

test('local and special playlists keep local media intact alongside normalized remote tracks', async t => {
  const music = useMusic()
  const fixture = [{ name: 'Test', id: '1234', url: 'https://ignored.invalid/audio', lrc: 'https://ignored.invalid/lyrics' }]
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(fixture))
  const originals = structuredClone(localSongsData.special_music)
  assert.equal(await music.applyCustomPlaylist('local', 'special_music'), true)
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(music.songs.value, originals)
  assert.equal(await music.applyCustomPlaylist('netease', '8894040639'), true)
  assert.equal(fetch.mock.callCount(), 1)
  const [remote, ...locals] = music.songs.value
  assert.equal(remote.sourceId, '1234')
  assert.equal(remote.lrc, '')
  assert.ok(remote.audioSources.length > 1)
  assert.deepEqual(locals, originals)
  assert.deepEqual(localSongsData.special_music, originals)
})
