import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSpotifyEmbed,
  cleanBiliTitle,
  extractBiliMetaCandidates,
  scoreNeteaseCandidate,
  pickBestMatch,
} from './online-counter.js'

test('parseSpotifyEmbed extracts playlist name and track list', () => {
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
  })
  assert.equal(parseSpotifyEmbed('<html>no script</html>'), null)
})

test('cleanBiliTitle extracts song title and artist hint from common Bilibili formats', () => {
  const q1 = cleanBiliTitle('【初音ミク】『メルト』MV')
  assert.ok(q1.query.includes('メルト'))

  const q2 = cleanBiliTitle('米津玄師 - Lemon')
  assert.equal(q2.artistHint, '米津玄師')
  assert.ok(q2.query.includes('Lemon'))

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

  const exactScore = scoreNeteaseCandidate(
    { title: 'Lemon', artist: '米津玄師', durationMs: 255000 },
    candidates[1]
  )
  assert.equal(exactScore, 1)

  const best = pickBestMatch(
    { title: 'Lemon', artist: '米津玄師', durationMs: 255000 },
    candidates
  )
  assert.deepEqual(best, {
    id: '536622304',
    name: 'Lemon',
    artist: '米津玄師',
    cover: 'https://p1.music.126.net/lemon.jpg',
    score: 1,
  })

  const none = pickBestMatch(
    { title: 'Completely Unrelated Song', artist: 'Nobody', durationMs: 120000 },
    candidates
  )
  assert.equal(none, null)
})

test('pickBestMatch rejects short-substring, wrong-artist, and huge-duration false positives', () => {
  const shortSubstring = pickBestMatch(
    { title: '新手可爱豪斯', artist: '', durationMs: 150000 },
    [{ id: 22740145, name: '可爱', ar: [{ name: '杨丞琳' }], al: { picUrl: '' }, dt: 220000 }]
  )
  assert.equal(shortSubstring, null)

  const wrongArtist = pickBestMatch(
    { title: 'Umbrella Piano Cover', artist: "Snail's House", durationMs: 200000 },
    [{ id: 2755533409, name: 'Umbrella (Instrumental Cover)', ar: [{ name: 'Sonny Ray Piano' }], al: { picUrl: '' }, dt: 200000 }]
  )
  assert.equal(wrongArtist, null)

  const hugeDurationMismatch = pickBestMatch(
    { title: '启程', artist: '', durationMs: 35000 },
    [{ id: 376100, name: '启程', ar: [{ name: '水木年华' }], al: { picUrl: '' }, dt: 245000 }]
  )
  assert.equal(hugeDurationMismatch, null)
})

test('pickBestMatch prefers playable free candidate over VIP/restricted duplicate and skips st=-200', () => {
  const preferred = pickBestMatch(
    { title: 'Lullaby', artist: "Snail's House", durationMs: 210000 },
    [
      { id: 485347101, name: 'Lullaby', ar: [{ name: "Snail's House" }], al: { picUrl: '' }, dt: 210000, fee: 1, privilege: { st: -1, pl: 0 } },
      { id: 465530020, name: 'Lullaby', ar: [{ name: "Snail's House" }], al: { picUrl: '' }, dt: 200000, fee: 0, privilege: { st: 0, pl: 320000 } },
    ]
  )
  assert.equal(preferred?.id, '465530020')

  const keepsRightArtist = pickBestMatch(
    { title: 'Magical Holiday', artist: "Snail's House", durationMs: 200000 },
    [
      { id: 1336856393, name: 'Magical Holiday', ar: [{ name: "Snail's House" }], al: { picUrl: '' }, dt: 200000, fee: 1, privilege: { st: -1, pl: 0 } },
      { id: 1487242439, name: 'Magical Holiday', ar: [{ name: 'The Elf Cottage Elves' }], al: { picUrl: '' }, dt: 200000, fee: 8, privilege: { st: 0, pl: 320000 } },
    ]
  )
  assert.equal(keepsRightArtist?.id, '1336856393')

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
    [
      { id: 2134588181, name: 'MIKU休息了 这是P主做的曲子', ar: [{ name: '和未來一起喝茶' }], al: { picUrl: '' }, dt: 180000, fee: 0, privilege: { st: -200, pl: 0 } },
    ]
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
      { tag_name: '原创歌曲', tag_type: 'old_channel', music_id: '' },
      { tag_name: '发现《Lemon》', tag_type: 'bgm', music_id: 'MA123' },
    ],
  })
  assert.deepEqual(res, [
    { query: 'Lemon', artistHint: '' },
    { query: '夜に駆ける', artistHint: 'YOASOBI' },
  ])
})
