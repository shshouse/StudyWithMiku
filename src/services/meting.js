import { songNameMap } from '../data/songNameMap.js'
import { createMusicClient, METING_BASES, MUSIC_PROVIDERS } from './musicProviders.js'
import { WORKER_API_BASE, fetchJsonWithTimeout } from '../utils/workerApi.js'
export { MUSIC_PROVIDERS, safeText as defuseHtml } from './musicProviders.js'

export const DEFAULT_PLAYLIST_ID = '17543418420'
export const DEFAULT_BITRATE = '2000'
export const BITRATE_OPTIONS = [
  { value: '2000', label: '高音质' },
  { value: '320', label: '标准音质' },
]

// Each capability selects its own providers; metadata never changes the audio chain.
const client = createMusicClient()
export const searchSongs = client.searchSongs
export const fetchLyrics = client.fetchLyrics
export const getAudioDuration = client.getAudioDuration
export const getCoverApi = (source = 'netease', index = 0) => {
  const mirrors = (MUSIC_PROVIDERS.cover[source] || []).filter(provider => provider !== 'direct')
  return METING_BASES[mirrors[index]] || ''
}
export const SEARCH_SOURCES = [
  { value: 'netease', label: '网易云' },
  { value: 'tencent', label: 'QQ音乐' },
]

export async function fetchPlaylist(source = 'netease', id = DEFAULT_PLAYLIST_ID, bitrate = DEFAULT_BITRATE, { signal } = {}) {
  try {
    const songs = await client.fetchPlaylist(source, id, bitrate, signal)
    if (source !== 'netease' || id !== DEFAULT_PLAYLIST_ID) return songs
    return songs.map(song => {
      const clean = song.name.replace(/\s*-\s*STUDY WITH MIKU ver.\s*-\s*$/, '')
      return { ...song, name: songNameMap[clean] || song.name }
    })
  } catch (error) {
    if (!signal?.aborted) console.error('所有歌单接口均不可用', error)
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
  let name = await client.fetchPlaylistName(source, id)
  if (!name && WORKER_API_BASE && source && id) {
    const params = new URLSearchParams({ platform: source, id })
    try {
      const data = await fetchJsonWithTimeout(`${WORKER_API_BASE}/playlist-name?${params}`, { timeoutMs: 4000 })
      if (typeof data?.name === 'string') name = data.name.trim()
    } catch { /* Playlist labels are optional. */ }
  }
  if (name) nameCache.set(key, name)
  return name
}
