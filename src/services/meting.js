const DEFAULT_PLAYLIST_ID = '17543418420'
const DEFAULT_BITRATE = '2000'
const REQUEST_TIMEOUT_MS = 6000
import { songNameMap } from '../data/songNameMap.js'

export { DEFAULT_PLAYLIST_ID, DEFAULT_BITRATE }

export const BITRATE_OPTIONS = [
  { value: '2000', label: '高音质' },
  { value: '320', label: '标准音质' },
]

const buildPlaylistUrl = (apiBase, server, id, bitrate) => {
  let url = `${apiBase}?server=${encodeURIComponent(server)}&type=playlist&id=${encodeURIComponent(id)}`
  if (bitrate && bitrate !== '320') url += `&br=${encodeURIComponent(bitrate)}`
  return url
}

const mapSongName = (originalName, id) => {
  const cleanName = originalName.replace(/\s*-\s*STUDY WITH MIKU ver.\s*-\s*$/, '')
  return id === DEFAULT_PLAYLIST_ID && songNameMap[cleanName] ? songNameMap[cleanName] : originalName
}

const buildSongUrl = (apiBase, server, id, bitrate) => {
  let url = `${apiBase}?server=${encodeURIComponent(server)}&type=song&id=${encodeURIComponent(id)}`
  if (bitrate && bitrate !== '320') url += `&br=${encodeURIComponent(bitrate)}`
  return url
}

export const defuseHtml = (value) => String(value ?? '')
  .replace(/</g, '＜')
  .replace(/>/g, '＞')
  .replace(/"/g, '＂')

const normalizeSongs = (data, id) => data.map(song => {
  const originalName = song.title || song.name
  return {
    name: defuseHtml(mapSongName(originalName, id)),
    artist: defuseHtml(song.author || song.artist || ''),
    url: song.url,
    cover: song.pic || song.cover,
    lrc: song.lrc ? defuseHtml(song.lrc) : song.lrc
  }
})

const env = import.meta.env || {}

const readApiBases = () => {
  return [...new Set([
    env.VITE_METING_API_1 || env.VITE_METING_API,
    env.VITE_METING_API_2,
  ].filter(Boolean))]
}

export const createMetingClient = (apiBases) => {
  let activeIndex = 0

  const getActiveApi = () => apiBases[activeIndex] || ''

  const requestPlaylist = async (apiBase, server, id, bitrate) => {
    const response = await fetch(buildPlaylistUrl(apiBase, server, id, bitrate), {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data)) throw new Error('响应不是歌曲数组')
    if (data.length === 0) throw new Error('歌单为空')
    return data
  }

  const fetchPlaylist = async (server = 'netease', id = DEFAULT_PLAYLIST_ID, bitrate = DEFAULT_BITRATE) => {
    if (apiBases.length === 0) {
      console.error('Meting API 未配置')
      return []
    }

    let lastError = null
    for (let offset = 0; offset < apiBases.length; offset++) {
      const index = (activeIndex + offset) % apiBases.length
      const apiBase = apiBases[index]
      try {
        const data = await requestPlaylist(apiBase, server, id, bitrate)
        activeIndex = index
        return normalizeSongs(data, id)
      } catch (error) {
        lastError = error
        console.warn('Meting API 请求失败', apiBase, error)
      }
    }
    console.error('Meting API 全部不可用', lastError)
    return []
  }

  const requestSong = async (apiBase, server, id, bitrate) => {
    const response = await fetch(buildSongUrl(apiBase, server, id, bitrate), {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data) || data.length === 0) throw new Error('歌曲为空')
    return data
  }

  const fetchSong = async (server = 'netease', id, bitrate = DEFAULT_BITRATE) => {
    if (apiBases.length === 0 || !id) return null
    for (let offset = 0; offset < apiBases.length; offset++) {
      const index = (activeIndex + offset) % apiBases.length
      const apiBase = apiBases[index]
      try {
        const data = await requestSong(apiBase, server, id, bitrate)
        activeIndex = index
        const normalized = normalizeSongs(data, '')
        return normalized[0] || null
      } catch (error) {
        console.warn('Meting 单曲请求失败', apiBase, id, error)
      }
    }
    return null
  }

  return { fetchPlaylist, fetchSong, getActiveApi }
}

const defaultClient = createMetingClient(readApiBases())

export const fetchPlaylist = defaultClient.fetchPlaylist
export const fetchSongById = defaultClient.fetchSong
export const getActiveMetingApi = defaultClient.getActiveApi

export const getStoredConfig = () => {
  return {
    platform: localStorage.getItem('music_platform') || 'netease',
    id: DEFAULT_PLAYLIST_ID
  }
}

export const saveConfig = (platform, id) => {
  localStorage.setItem('music_platform', platform)
  localStorage.setItem('music_id', id)
}
export const PLAYLIST_NAME_API = String(env.VITE_WS_URL || '')
  .replace(/^ws/, 'http')
  .replace(/\/ws\/?$/, '')

const getPlaylistNameUrl = (platform, id) => {
  if (!PLAYLIST_NAME_API || !platform || !id) return ''
  return `${PLAYLIST_NAME_API}/playlist-name?platform=${encodeURIComponent(platform)}&id=${encodeURIComponent(id)}`
}

export const fetchPlaylistName = async (platform, id) => {
  const url = getPlaylistNameUrl(platform, id)
  if (!url) return ''
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
    if (!response.ok) return ''
    const data = await response.json()
    return typeof data?.name === 'string' ? data.name.trim() : ''
  } catch {
    return ''
  }
}
