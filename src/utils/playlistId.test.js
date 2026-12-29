import test from 'node:test'
import assert from 'node:assert/strict'
import { extractPlaylistId } from './playlistId.js'

test('extractPlaylistId keeps netease & tencent & plain id behavior', () => {
  assert.deepEqual(extractPlaylistId('6957642654'), {
    id: '6957642654',
    platform: '',
    raw: '6957642654',
  })

  assert.deepEqual(extractPlaylistId('https://music.163.com/#/playlist?id=6957642654'), {
    id: '6957642654',
    platform: 'netease',
    raw: 'https://music.163.com/#/playlist?id=6957642654',
  })

  assert.deepEqual(extractPlaylistId('https://y.qq.com/n/ryqq/playlist/7455666076'), {
    id: '7455666076',
    platform: 'tencent',
    raw: 'https://y.qq.com/n/ryqq/playlist/7455666076',
  })

  assert.deepEqual(extractPlaylistId('https://i.y.qq.com/n2/m/share/details/taoge.html?id=7455666076'), {
    id: '7455666076',
    platform: 'tencent',
    raw: 'https://i.y.qq.com/n2/m/share/details/taoge.html?id=7455666076',
  })
})

test('non-playlist paths reject both query IDs and numeric fallbacks without breaking share links', () => {
  for (const raw of [
    'https://music.163.com/#/song?id=12345678',
    'https://music.163.com/#/album?id=12345678',
    'https://music.163.com/user/home?id=12345678',
    '分享 https://music.163.com/m/song/12345678/?userid=55555555',
    'https://y.qq.com/n/ryqq/songDetail/12345678',
    'https://i.y.qq.com/n2/m/share/details/album.html?id=12345678',
  ]) assert.equal(extractPlaylistId(raw).id, '', raw)

  assert.equal(extractPlaylistId('分享 https://music.163.com/m/playlist?id=12345678&userid=55555555').id, '12345678')
  assert.equal(extractPlaylistId('https://y.qq.com/share?disstid=12345678').id, '12345678')
})

test('extractPlaylistId parses Spotify playlist links, URIs, and bare IDs', () => {
  assert.deepEqual(
    extractPlaylistId('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abcdef'),
    {
      id: '37i9dQZF1DXcBWIGoYBM5M',
      platform: 'spotify',
      raw: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abcdef',
    }
  )

  assert.deepEqual(
    extractPlaylistId('https://open.spotify.com/intl-zh/playlist/37i9dQZF1DXcBWIGoYBM5M'),
    {
      id: '37i9dQZF1DXcBWIGoYBM5M',
      platform: 'spotify',
      raw: 'https://open.spotify.com/intl-zh/playlist/37i9dQZF1DXcBWIGoYBM5M',
    }
  )

  assert.deepEqual(
    extractPlaylistId('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M'),
    {
      id: '37i9dQZF1DXcBWIGoYBM5M',
      platform: 'spotify',
      raw: 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M',
    }
  )

  assert.deepEqual(
    extractPlaylistId('37i9dQZF1DXcBWIGoYBM5M'),
    {
      id: '37i9dQZF1DXcBWIGoYBM5M',
      platform: 'spotify',
      raw: '37i9dQZF1DXcBWIGoYBM5M',
    }
  )

  assert.deepEqual(
    extractPlaylistId('https://open.spotify.com/track/1234567890abcdef123456'),
    {
      id: '',
      platform: 'spotify',
      raw: 'https://open.spotify.com/track/1234567890abcdef123456',
    }
  )
})

test('extractPlaylistId parses Bilibili favlist URLs and ml IDs, rejects b23.tv', () => {
  assert.deepEqual(
    extractPlaylistId('https://space.bilibili.com/686127/favlist?fid=1052622027&ftype=create'),
    {
      id: '1052622027',
      platform: 'bilibili',
      raw: 'https://space.bilibili.com/686127/favlist?fid=1052622027&ftype=create',
    }
  )

  assert.deepEqual(
    extractPlaylistId('https://www.bilibili.com/medialist/detail/ml1052622027'),
    {
      id: '1052622027',
      platform: 'bilibili',
      raw: 'https://www.bilibili.com/medialist/detail/ml1052622027',
    }
  )

  assert.deepEqual(
    extractPlaylistId('https://www.bilibili.com/list/ml1052622027'),
    {
      id: '1052622027',
      platform: 'bilibili',
      raw: 'https://www.bilibili.com/list/ml1052622027',
    }
  )

  assert.deepEqual(
    extractPlaylistId('ml1052622027'),
    {
      id: '1052622027',
      platform: 'bilibili',
      raw: 'ml1052622027',
    }
  )

  assert.deepEqual(
    extractPlaylistId('https://b23.tv/abc1234'),
    {
      id: '',
      platform: 'bilibili',
      raw: 'https://b23.tv/abc1234',
    }
  )
})
