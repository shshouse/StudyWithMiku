import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setAPlayerInstance } from '../utils/eventBus.js'

const dataModule = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64')
const service = dataModule(`
 export const DEFAULT_PLAYLIST_ID = 'initial';
 export const DEFAULT_BITRATE = '320';
 export const BITRATE_OPTIONS = [];
 export const getStoredConfig = () => ({platform:'netease',id:'initial'});
 export const saveConfig = () => {};
 export const fetchPlaylist = (...args) => globalThis.__musicTestFetch(...args);
`)
const url = new URL('./useMusic.js', import.meta.url)
const source = (await readFile(url, 'utf8'))
  .replace("from 'vue'", `from '${import.meta.resolve('vue')}'`)
  .replace("from '../services/meting.js'", `from '${service}'`)
  .replace("from '../services/playlistImport.js'", `from '${new URL('../services/playlistImport.js', url)}'`)
  .replace("from '../data/localSongs.js'", `from '${new URL('../data/localSongs.js', url)}'`)
  .replace("from '../utils/eventBus.js'", `from '${new URL('../utils/eventBus.js', url)}'`)
const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
test.afterEach(() => setAPlayerInstance(null))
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

test('a rejected cancelled selection cannot clear loading or replace a newer playlist', async () => {
  let finish
  globalThis.__musicTestFetch = (platform, id, bitrate, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason))
    finish = resolve
  })
  const music = await fixture()
  const stale = music.applyCustomPlaylist('netease', 'old')
  const current = music.applyCustomPlaylist('tencent', 'new')
  assert.equal(await stale, null)
  assert.equal(music.loading.value, true)
  finish([{ name: 'new song', url: '/new' }])
  assert.equal(await current, true)
  assert.equal(music.playlistId.value, 'new')
  assert.equal(music.platform.value, 'tencent')
  assert.equal(music.loading.value, false)
})

function queuePlayer(order) {
  const audios = ['A', 'B', 'C'].map(name => ({ name, url: `/${name}` }))
  const row = ({ name }, index) => {
    const number = { textContent: String(index + 1) }
    return { name, number, querySelector: () => number }
  }
  const listOl = {
    children: audios.map(row),
    insertBefore(item, before) {
      this.children.splice(this.children.indexOf(item), 1)
      this.children.splice(this.children.indexOf(before), 0, item)
    },
  }
  const player = {
    options: { order }, randomOrder: [2, 0, 1],
    lrc: { parsed: ['A', , 'C'] },
    template: { listOl }, container: { querySelectorAll: () => listOl.children.map(child => child.name) },
    events: { trigger() { assert.fail('queue insertion must not emit a synthetic switch') } },
    list: {
      audios, index: 0,
      add(song) {
        // Match APlayer 1.10.1: add replaces the array and regenerates randomOrder.
        this.audios = this.audios.concat(song)
        player.randomOrder = this.audios.map((_, index) => index)
        listOl.children.push(row(song, this.audios.length - 1))
      },
    },
  }
  setAPlayerInstance(player)
  return player
}

test('play next keeps the APlayer rows, sparse lyric cache and provider identity aligned', async () => {
  const music = await fixture()
  const player = queuePlayer('list')
  const song = {
    name: 'D', artist: 'Test', url: '/D', cover: '/cover', duration: 123,
    source: 'tencent', sourceId: 'dd', audioSources: ['/D', '/fallback'], coverSources: ['/cover', '/art'], lrc: '',
  }
  assert.equal(music.addSongToQueue(song, 'next'), true)
  assert.equal(player.list.index, 0)
  assert.deepEqual(music.songs.value.map(item => item.name), ['A', 'D', 'B', 'C'])
  assert.deepEqual(player.template.listCurs, ['A', 'D', 'B', 'C'])
  assert.deepEqual(player.template.listOl.children.map(child => child.number.textContent), ['1', '2', '3', '4'])
  assert.deepEqual(player.lrc.parsed, ['A', undefined, , 'C'])
  const added = player.list.audios[1]
  assert.deepEqual(added, { ...song, queueAdded: true })
  assert.notEqual(added.audioSources, song.audioSources)
  assert.notEqual(added.coverSources, song.coverSources)
})

test('shuffle next and append preserve existing playback order and lyric indexes', async () => {
  const music = await fixture()
  const player = queuePlayer('random')
  music.addSongToQueue({ name: 'D', url: '/D' }, 'next')
  music.addSongToQueue({ name: 'E', url: '/E' }, 'end')
  assert.deepEqual(player.randomOrder, [2, 0, 3, 1, 4])
  assert.deepEqual(music.songs.value.map(item => item.name), ['A', 'B', 'C', 'D', 'E'])
  assert.deepEqual(player.lrc.parsed, ['A', , 'C'])
  assert.equal(player.list.index, 0)
})
