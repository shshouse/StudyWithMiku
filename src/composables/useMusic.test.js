import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const dataModule = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64')
const service = dataModule(`
 export const DEFAULT_PLAYLIST_ID = 'initial';
 export const DEFAULT_BITRATE = '320';
 export const BITRATE_OPTIONS = [];
 export const getStoredConfig = () => ({platform:'netease',id:'initial'});
 export const saveConfig = (platform, id) => {
   localStorage.setItem('music_platform', platform);
   localStorage.setItem('music_id', id);
 };
 export const fetchPlaylist = (...args) => globalThis.__musicTestFetch(...args);
`)
const url = new URL('./useMusic.js', import.meta.url)
const source = (await readFile(url, 'utf8'))
  .replace("from 'vue'", `from '${import.meta.resolve('vue')}'`)
  .replace("from '../services/meting.js'", `from '${service}'`)
  .replace("from '../services/playlistImport.js'", `from '${new URL('../services/playlistImport.js', url)}'`)
  .replace("from '../data/localSongs.js'", `from '${new URL('../data/localSongs.js', url)}'`)
const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
test.after(() => {
  savedStorage ? Object.defineProperty(globalThis, 'localStorage', savedStorage) : delete globalThis.localStorage
  delete globalThis.__musicTestFetch
})
let sequence = 0
async function fixture() {
  const values = new Map()
  globalThis.localStorage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) }
  return (await import(dataModule(source + `\nexport const __fixtureId = ${sequence++};`))).useMusic()
}

test('stale initial playlist returns null and cannot overwrite a later choice', async () => {
  const pending = new Map()
  globalThis.__musicTestFetch = (platform, id) => new Promise(resolve => pending.set(id, resolve))
  const music = await fixture()
  const initial = music.loadSongs()
  const selected = music.applyCustomPlaylist('netease', 'chosen')
  pending.get('chosen')([{ name: 'chosen song', url: '/chosen' }])
  assert.equal(await selected, true)
  pending.get('initial')([{ name: 'old song', url: '/old' }])
  assert.equal(await initial, null)
  assert.equal(music.songs.value.length, 1)
  assert.equal(music.songs.value[0].name, 'chosen song')
})

test('bitrate change resolves only when its playlist response is ready', async () => {
  let resolve
  globalThis.__musicTestFetch = () => new Promise(done => { resolve = done })
  const music = await fixture()
  let settled = false
  const change = music.setBitrate('2000').then(result => { settled = true; return result })
  await Promise.resolve()
  assert.equal(settled, false)
  resolve([{ name: 'high quality', url: '/hq' }])
  assert.equal(await change, true)
  assert.equal(music.songs.value[0].url, '/hq')
})

test('bitrate changes cannot displace a pending selection or reload the previous playlist at completion', async () => {
  const music = await fixture()
  const calls = []
  let finish
  globalThis.__musicTestFetch = (platform, id, bitrate) => {
    calls.push([platform, id, bitrate])
    if (id === 'B' && bitrate === '320') return new Promise(resolve => { finish = resolve })
    return [{ name: id }]
  }
  await music.applyCustomPlaylist('tencent', 'A')
  const selection = music.applyCustomPlaylist('netease', 'B')
  assert.equal(await music.setBitrate('2000'), null)
  assert.equal(music.bitrate.value, '320')
  assert.equal(localStorage.getItem('music_bitrate'), null)
  finish([{ name: 'B' }])
  await Promise.resolve()
  assert.equal(music.loading.value, false)
  const quality = music.setBitrate('2000')
  assert.equal(await selection, true)
  assert.equal(await quality, true)
  assert.deepEqual(calls, [['tencent', 'A', '320'], ['netease', 'B', '320'], ['netease', 'B', '2000']])
  assert.equal(music.songs.value[0].name, 'B')
})

test('default playlist replaces the current selection and stored IDs only on success', async () => {
  const music = await fixture()
  globalThis.__musicTestFetch = async (_, id) => [{ name: id }]
  await music.applyCustomPlaylist('tencent', 'A')
  const checkSelection = (platform, id) => {
    assert.deepEqual(music.metingConfig.value, { platform, id })
    assert.deepEqual([music.platform.value, music.playlistId.value, music.songs.value[0].name], [platform, id, id])
    assert.deepEqual(['music_platform', 'playlist_id', 'music_id'].map(k => localStorage.getItem(k)), [platform, id, id])
  }
  globalThis.__musicTestFetch = async () => []
  assert.equal(await music.resetToLocal(), false)
  checkSelection('tencent', 'A')
  globalThis.__musicTestFetch = async (_, id) => [{ name: id }]
  const stale = music.resetToLocal()
  checkSelection('tencent', 'A')
  await music.applyCustomPlaylist('tencent', 'B')
  assert.equal(await stale, null)
  checkSelection('tencent', 'B')
  assert.equal(await music.resetToLocal(), true)
  checkSelection('netease', music.DEFAULT_PLAYLIST_ID)
})
