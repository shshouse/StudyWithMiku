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

const defuseHtml = (value) => String(value ?? '')
  .replace(/</g, '＜')
  .replace(/>/g, '＞')
  .replace(/"/g, '＂')

const buildSongUrl = (apiBase, server, id, bitrate) => {
  let url = `${apiBase}?server=${encodeURIComponent(server)}&type=url&id=${encodeURIComponent(id)}`
  if (bitrate) url += `&br=${encodeURIComponent(bitrate)}`
  return url
}

const getSongId = (url) => {
  const matched = /[?&]id=([^&#]+)/.exec(String(url ?? ''))
  return matched ? matched[1] : ''
}

const normalizeSongs = (data, id, server, bitrate, apiBases, activeApi) => data.map(song => {
  const originalName = song.title || song.name
  const songId = getSongId(song.url)
  // 播放失败时（公共实例有时返回 HTTP 200 + 空 HTML），换另一个公共实例再试一次
  const fallbackUrls = songId
    ? [...new Set(apiBases
        .filter(apiBase => apiBase !== activeApi)
        .map(apiBase => buildSongUrl(apiBase, server, songId, bitrate)))]
    : []

  return {
    name: defuseHtml(mapSongName(originalName, id)),
    artist: defuseHtml(song.author || song.artist || ''),
    url: song.url,
    fallbackUrls,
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
        return normalizeSongs(data, id, server, bitrate, apiBases, apiBase)
      } catch (error) {
        lastError = error
        console.warn('Meting API 请求失败', apiBase, error)
      }
    }
    console.error('Meting API 全部不可用', lastError)
    return []
  }

  return { fetchPlaylist, getActiveApi }
}

const defaultClient = createMetingClient(readApiBases())

export const fetchPlaylist = defaultClient.fetchPlaylist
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
