import { songNameMap } from '../data/songNameMap.js'
import { createMusicClient, METING_BASES, MUSIC_PROVIDERS } from './musicProviders.js'
export { MUSIC_PROVIDERS } from './musicProviders.js'

export const DEFAULT_PLAYLIST_ID = '17543418420'
export const DEFAULT_BITRATE = '2000'
export const BITRATE_OPTIONS = [
  { value: '2000', label: '高音质' },
  { value: '320', label: '标准音质' },
]

// Fixed per-capability provider order, shared in dev and production. There is
// deliberately no active global Meting endpoint that leaks into other tasks.
const client = createMusicClient()
export const searchSongs = client.searchSongs
export const fetchLyrics = client.fetchLyrics
export const getAudioDuration = client.getAudioDuration
export const getCoverApi = () => METING_BASES[MUSIC_PROVIDERS.cover.netease.find(provider => provider !== 'direct')]
export const SEARCH_SOURCES = [
  { value: 'netease', label: '网易云' },
  { value: 'tencent', label: 'QQ音乐' },
]

export async function fetchPlaylist(source = 'netease', id = DEFAULT_PLAYLIST_ID, bitrate = DEFAULT_BITRATE) {
  try {
    const songs = await client.fetchPlaylist(source, id, bitrate)
    return songs.map(song => {
      const original = song.name
      const clean = original.replace(/\s*-\s*STUDY WITH MIKU ver.\s*-\s*$/, '')
      return { ...song, name: id === DEFAULT_PLAYLIST_ID && songNameMap[clean] ? songNameMap[clean] : original }
    })
  } catch (error) {
    console.error('所有歌单接口均不可用', error)
    return []
  }
}

export const getStoredConfig = () => ({
  platform: localStorage.getItem('music_platform') || 'netease',
  id: DEFAULT_PLAYLIST_ID,
})
export const saveConfig = (platform, id) => {
  localStorage.setItem('music_platform', platform)
  localStorage.setItem('music_id', id)
}
const nameCache = new Map()
export async function fetchPlaylistName(source, id) {
  const key = `${source}:${id}`
  if (nameCache.has(key)) return nameCache.get(key)
  const name = await client.fetchPlaylistName(source, id)
  if (name) nameCache.set(key, name)
  return name
}
