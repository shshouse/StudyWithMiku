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
const readApiBases = () => [...new Set([
  env.VITE_METING_API_1 || env.VITE_METING_API,
  env.VITE_METING_API_2,
].filter(Boolean))]

const playlistNameCache = new Map()

export const createMetingClient = (apiBases) => {
  let activeIndex = 0
  let activeApi = apiBases[0] || ''

  const getActiveApi = () => activeApi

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
    let lastError = null
    for (let offset = 0; offset < apiBases.length; offset++) {
      const index = (activeIndex + offset) % apiBases.length
      const apiBase = apiBases[index]
      try {
        const data = await requestPlaylist(apiBase, server, id, bitrate)
        activeIndex = index
        activeApi = apiBase
        return normalizeSongs(data, id)
      } catch (error) {
        lastError = error
        console.warn('Meting API 请求失败', apiBase, error)
      }
    }

    if (import.meta.env.DEV && server === 'netease') {
      try {
        const response = await fetch(`/api/music/playlist?id=${encodeURIComponent(id)}`, {
          signal: AbortSignal.timeout(10000),
        })
        if (response.ok) {
          const data = await response.json()
          if (Array.isArray(data.songs) && data.songs.length) {
            playlistNameCache.set(`${server}:${id}`, data.name || '')
            return data.songs
          }
        }
      } catch (error) {
        console.error('Netease playlist fallback error:', error)
      }
    }

    if (lastError) console.error('Meting API 全部不可用', lastError)
    return []
  }

  return { fetchPlaylist, getActiveApi }
}

const defaultClient = createMetingClient(readApiBases())
export const fetchPlaylist = defaultClient.fetchPlaylist
export const getActiveMetingApi = defaultClient.getActiveApi

export const unifiedSearchEndpoint = String(env.VITE_UNIFIED_MUSIC_API || '').replace(/\/$/, '')
export const endpoint = unifiedSearchEndpoint || env.VITE_MUSIC_SEARCH_API || readApiBases()[0] || (import.meta.env.DEV ? '/api/music/search' : '')

export const SEARCH_SOURCES = [
  { value: 'netease', label: '网易云', meting: 'netease' },
  { value: 'tencent', label: 'QQ音乐', meting: 'tencent' },
  { value: 'kugou', label: '酷狗音乐', meting: 'kugou' },
]

export async function searchSongs(keyword, bitrate, signal, source = 'netease') {
  if (!endpoint) throw new Error('未配置音乐搜索服务')
  const url = new URL(endpoint, location.href)
  const sourceConfig = SEARCH_SOURCES.find(item => item.value === source) || SEARCH_SOURCES[0]
  if (unifiedSearchEndpoint || env.VITE_MUSIC_SEARCH_API || endpoint.startsWith('/api/')) {
    url.searchParams.set('keywords', keyword)
    url.searchParams.set('source', unifiedSearchEndpoint ? source : sourceConfig.meting)
  } else {
    url.searchParams.set('server', sourceConfig.meting)
    url.searchParams.set('type', 'search')
    url.searchParams.set('limit', '20')
  }
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('搜索不可用')
  const payload = await response.json()
  const result = payload.result || payload.data || payload
  const songs = Array.isArray(result) ? result : (result.songs || result.list || [])
  if (payload.code !== undefined && payload.code !== 200 && payload.code !== 0) throw new Error('搜索失败')
  const activeApi = getActiveMetingApi()
  return songs.slice(0, 20).map(song => {
    const directUrl = song.url || song.music_url || song.musicUrl || ''
    let urlId = ''
    try { urlId = new URL(directUrl, location.href).searchParams.get('id') || '' } catch { /* keep empty */ }
    const id = String(song.id ?? song.song_id ?? song.songId ?? urlId)
    return { song, directUrl, id }
  }).filter(({ song, id }) => id && (song.name || song.title)).map(({ song, directUrl, id }) => {
    const name = song.name || song.title
    const artist = song.artist || song.author || song.singer ||
      (song.artists || []).map(a => a.name || a).join(' / ')
    const cover = song.cover || song.pic || song.picUrl || song.album?.picUrl || ''
    const provider = song.source || song.platform || sourceConfig.meting
    const media = directUrl || (endpoint.startsWith('/api/music/')
      ? `/api/music/url?id=${encodeURIComponent(id)}`
      : `${activeApi}?server=${encodeURIComponent(provider)}&type=url&id=${encodeURIComponent(id)}&br=${encodeURIComponent(bitrate)}`)
    return {
      name: defuseHtml(name),
      artist: defuseHtml(artist),
      url: media,
      lrc: song.lrc || song.lyric || (provider === 'netease'
        ? (endpoint.startsWith('/api/music/') ? `/api/music/lyric?id=${encodeURIComponent(id)}` : `${activeApi}?server=netease&type=lrc&id=${encodeURIComponent(id)}`) : ''),
      cover: /^https?:\/\//.test(cover) ? cover.replace(/^http:/, 'https:') : '',
      source: provider, sourceId: id,
    }
  })
}

export const getStoredConfig = () => ({
  platform: localStorage.getItem('music_platform') || 'netease',
  id: DEFAULT_PLAYLIST_ID
})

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
  const cachedName = playlistNameCache.get(`${platform}:${id}`)
  if (cachedName) return cachedName
  if (import.meta.env.DEV && platform === 'netease') {
    try {
      const response = await fetch(`/api/music/playlist?id=${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) return ''
      const data = await response.json()
      const name = typeof data?.name === 'string' ? data.name.trim() : ''
      if (name) playlistNameCache.set(`${platform}:${id}`, name)
      return name
    } catch {
      return ''
    }
  }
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
