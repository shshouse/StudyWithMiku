import { ref } from 'vue'
import { fetchPlaylist, getStoredConfig, saveConfig, DEFAULT_PLAYLIST_ID, DEFAULT_BITRATE, BITRATE_OPTIONS } from '../services/meting.js'
import { loadImportedPlaylist, isImportPlatform, clearCachedImport, clearSessionSongs } from '../services/playlistImport.js'
import { localSongsData } from '../data/localSongs.js'
import { getAPlayerInstance } from '../utils/eventBus.js'

const songs = ref([])
const loading = ref(false)
const importProgress = ref(null)
const lastImportStats = ref(null)
const metingConfig = ref(getStoredConfig())
const playlistId = ref(localStorage.getItem('playlist_id') || DEFAULT_PLAYLIST_ID)
const platform = ref(localStorage.getItem('music_platform') || 'netease')
const bitrate = ref(localStorage.getItem('music_bitrate') || DEFAULT_BITRATE)

let loadRequestId = 0
let activeLoadController = null

// Cloudflare 机房出口被 B 站网关拦截返回 412，国内中转就绪前暂隐藏 B 站收藏夹入口
const PLATFORMS = [
  { value: 'netease', label: '网易云' },
  { value: 'tencent', label: 'QQ音乐' },
  { value: 'spotify', label: 'Spotify' },
]

const CUSTOM_KEY = 'custom_playlists'
const isValidPlatform = (p) => PLATFORMS.some(x => x.value === p)

const loadCustomPlaylists = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter(p => p && isValidPlatform(p.platform) && String(p.playlistId || '').trim())
  } catch {
    return []
  }
}

const customPlaylists = ref(loadCustomPlaylists())

const persistCustom = (list) => {
  customPlaylists.value = list
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(list))
  } catch (e) {
    console.error('Failed to save custom playlists:', e)
  }
}

const addCustomPlaylist = (p, id, name) => {
  if (!isValidPlatform(p)) return false
  const pid = String(id || '').trim()
  if (!pid) return false
  const existing = customPlaylists.value.find(x => x.platform === p && x.playlistId === pid)
  const title = String(name || '').trim().slice(0, 50) || existing?.name || `ID:${pid}`
  const rest = customPlaylists.value.filter(x => !(x.platform === p && x.playlistId === pid))
  persistCustom([{ name: title, platform: p, playlistId: pid }, ...rest])
  return true
}

const removeCustomPlaylist = (p, id) => {
  persistCustom(customPlaylists.value.filter(x => !(x.platform === p && x.playlistId === id)))
  if (isImportPlatform(p)) {
    clearCachedImport(p, id)
  }
}

const invalidateActiveImportSession = () => {
  if (isImportPlatform(platform.value) && playlistId.value) {
    clearSessionSongs(platform.value, playlistId.value)
  }
}

export const useMusic = () => {

  const loadMetingSongs = async (targetPlatform, id, { refresh = false, syncTracks = false } = {}) => {
    activeLoadController?.abort()
    const controller = new AbortController()
    activeLoadController = controller

    const requestId = ++loadRequestId
    loading.value = true
    importProgress.value = null
    if (isImportPlatform(targetPlatform)) {
      lastImportStats.value = null
    }

    try {
      let playlist
      if (targetPlatform === 'local') {
        playlist = localSongsData[id] || []
      } else if (isImportPlatform(targetPlatform)) {
        const result = await loadImportedPlaylist(targetPlatform, id, {
          refresh,
          syncTracks,
          bitrate: bitrate.value,
          signal: controller.signal,
          onProgress: (done, total) => {
            if (requestId === loadRequestId) {
              importProgress.value = { done, total }
            }
          },
        })
        if (requestId !== loadRequestId || result.error === 'aborted') return null
        lastImportStats.value = {
          matched: result.matched,
          total: result.total,
          rawTotal: result.rawTotal || result.total,
          truncated: Boolean(result.truncated),
          name: result.name,
          error: result.error || '',
        }
        playlist = result.songs || []
      } else {
        playlist = await fetchPlaylist(targetPlatform, id, bitrate.value, { signal: controller.signal })

        if (id === '8894040639' && targetPlatform === 'netease') {
          const specialMusicSongs = localSongsData.special_music || []
          playlist = [...playlist, ...specialMusicSongs]
        }
      }

      if (requestId !== loadRequestId) return null

      if (playlist.length > 0) {
        songs.value = playlist
        saveConfig(targetPlatform, id)
        metingConfig.value = { platform: targetPlatform, id }
        return true
      }
    } catch (error) {
      if (requestId !== loadRequestId || error?.name === 'AbortError') return null
      console.error('Load meting songs error:', error)
    } finally {
      if (activeLoadController === controller) {
        activeLoadController = null
      }
      if (requestId === loadRequestId) {
        loading.value = false
        importProgress.value = null
      }
    }
    return false
  }

  const loadSongs = async () => {
    const ok = await loadMetingSongs(metingConfig.value.platform, playlistId.value)
    if (import.meta.env?.DEV && ok === false && !loading.value && !songs.value.length) {
      songs.value = localSongsData.special_music.map(song => ({ ...song, source: 'local' }))
      return true
    }
    return ok
  }

  const updateMetingPlaylist = (targetPlatform, id) => {
    return loadMetingSongs(targetPlatform, id)
  }

  const setPlaylistId = (id) => {
    playlistId.value = id
    localStorage.setItem('playlist_id', id)
  }

  const resetPlaylistId = () => {
    playlistId.value = DEFAULT_PLAYLIST_ID
    localStorage.setItem('playlist_id', DEFAULT_PLAYLIST_ID)
  }

  const setPlatform = (p) => {
    platform.value = p
    localStorage.setItem('music_platform', p)
  }

  const setBitrate = (br) => {
    bitrate.value = br
    localStorage.setItem('music_bitrate', br)
    return loadMetingSongs(platform.value, playlistId.value)
  }

  const applyCustomPlaylist = async (p, id, { syncTracks = false } = {}) => {
    const ok = await loadMetingSongs(p, id, { syncTracks })
    if (ok === null) return null
    if (!ok) return false
    setPlatform(p)
    setPlaylistId(id)
    return true
  }

  const refreshImportedPlaylist = async (p, id) => {
    const ok = await loadMetingSongs(p, id, { refresh: true })
    if (ok === null) return null
    if (!ok) return false
    setPlatform(p)
    setPlaylistId(id)
    return true
  }

  const resetToLocal = async () => {
    setPlatform('netease')
    resetPlaylistId()
    return loadMetingSongs('netease', DEFAULT_PLAYLIST_ID)
  }

  const addSongToQueue = (song, placement = 'end') => {
    const player = getAPlayerInstance()
    if (loading.value || !song?.url || !player?.list?.add) return false
    const queuedSong = {
      name: String(song.name || '').slice(0, 200),
      artist: String(song.artist || '').slice(0, 200),
      url: String(song.url),
      cover: String(song.cover || ''),
      lrc: song.lrc || '',
      source: String(song.source || ''),
      sourceId: String(song.sourceId || ''),
      audioSources: song.audioSources ? [...song.audioSources] : undefined,
      coverSources: song.coverSources ? [...song.coverSources] : undefined,
      duration: song.duration || 0,
      queueAdded: true,
    }

    const oldLength = player.list.audios.length
    const currentIndex = player.list.index
    const playNext = placement === 'next' && currentIndex >= 0 && currentIndex < oldLength
    // APlayer 1.10.1 replaces audios and reshuffles randomOrder on every add.
    const shuffle = player.options?.order === 'random'
    const previousOrder = shuffle && player.randomOrder?.length === oldLength ? [...player.randomOrder] : null
    player.list.add(queuedSong)

    const audios = player.list.audios
    if (shuffle && oldLength) {
      // Keep audio and lyric indexes stable; only change the playback order.
      const order = previousOrder || player.randomOrder.filter(index => index !== oldLength)
      order.splice(playNext ? order.indexOf(currentIndex) + 1 : order.length, 0, oldLength)
      player.randomOrder = order
    } else if (playNext && currentIndex + 1 < oldLength) {
      const targetIndex = currentIndex + 1
      audios.splice(targetIndex, 0, audios.pop())

      // parsed is a sparse, index-based cache, not a complete copy of the list.
      const parsed = player.lrc?.parsed
      if (parsed && targetIndex < parsed.length) parsed.splice(targetIndex, 0, undefined)

      const listOl = player.template?.listOl
      if (listOl?.children?.length === audios.length) {
        listOl.insertBefore(listOl.children[oldLength], listOl.children[targetIndex])
        for (let index = targetIndex; index < audios.length; index++) {
          const number = listOl.children[index].querySelector('.aplayer-list-index')
          if (number) number.textContent = String(index + 1)
        }
        player.template.listCurs = player.container.querySelectorAll('.aplayer-list-cur')
      }
    }

    songs.value = [...audios]
    return true
  }

  return {
    songs,
    loading,
    importProgress,
    lastImportStats,
    metingConfig,
    playlistId,
    platform,
    bitrate,
    customPlaylists,
    addCustomPlaylist,
    removeCustomPlaylist,
    invalidateActiveImportSession,
    loadSongs,
    updateMetingPlaylist,
    setPlaylistId,
    resetPlaylistId,
    setPlatform,
    setBitrate,
    applyCustomPlaylist,
    refreshImportedPlaylist,
    resetToLocal,
    addSongToQueue,
    isImportPlatform,
    DEFAULT_PLAYLIST_ID,
    PLATFORMS,
    BITRATE_OPTIONS
  }
}
