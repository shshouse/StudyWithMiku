import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { STICKER_FILES, STICKER_IDS, buildStickerMessage, getStickerId, getStickerUrl } from './stickers.js'
import { recommendPlaylists, LATEST_PLAYLIST_VERSION } from './playlists.js'

test('selectable stickers round-trip while retired stickers stay hidden from picker but still render in history', () => {
  for (const id of Object.keys(STICKER_FILES).map(Number)) {
    assert.equal(getStickerId(`[sticker:${id}]`), id)
    assert.equal(existsSync(new URL(`../../public${getStickerUrl(id)}`, import.meta.url)), true)
  }
  for (const id of STICKER_IDS) {
    assert.equal(getStickerId(buildStickerMessage(id)), id)
  }
  assert.equal(STICKER_IDS.includes(5), false)
  assert.equal(buildStickerMessage(5), '')
})

test('recommended playlists have unique platform/ID pairs and a content-derived version', () => {
  const ids = recommendPlaylists.map(playlist => `${playlist.platform}:${playlist.playlistId}`)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(JSON.parse(LATEST_PLAYLIST_VERSION), recommendPlaylists)
  const edited = recommendPlaylists.map((playlist, index) => index ? playlist : { ...playlist, desc: 'changed' })
  assert.notEqual(LATEST_PLAYLIST_VERSION, JSON.stringify(edited))
  assert.notEqual(LATEST_PLAYLIST_VERSION, JSON.stringify([...recommendPlaylists].reverse()))
})
