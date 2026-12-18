import { ref } from 'vue'
import { fetchPlaylist, getStoredConfig, saveConfig, DEFAULT_PLAYLIST_ID, DEFAULT_BITRATE, BITRATE_OPTIONS } from '../services/meting.js'
import { localSongsData } from '../data/localSongs.js'
import { getAPlayerInstance } from '../utils/eventBus.js'

const songs = ref([])
const loading = ref(false)
const metingConfig = ref(getStoredConfig())
const playlistId = ref(localStorage.getItem('playlist_id') || DEFAULT_PLAYLIST_ID)
const platform = ref(localStorage.getItem('music_platform') || 'netease')
const bitrate = ref(localStorage.getItem('music_bitrate') || DEFAULT_BITRATE)

let loadRequestId = 0

const PLATFORMS = [
  { value: 'netease', label: '网易云' },
  { value: 'tencent', label: 'QQ音乐' },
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
  const playlistId = String(id || '').trim()
  if (!playlistId) return false
  const existing = customPlaylists.value.find(x => x.platform === p && x.playlistId === playlistId)
  const title = String(name || '').trim().slice(0, 50) || existing?.name || `ID:${playlistId}`
  const rest = customPlaylists.value.filter(x => !(x.platform === p && x.playlistId === playlistId))
  persistCustom([{ name: title, platform: p, playlistId }, ...rest])
  return true
}

const removeCustomPlaylist = (p, id) => {
  persistCustom(customPlaylists.value.filter(x => !(x.platform === p && x.playlistId === id)))
}

export const useMusic = () => {

  const loadMetingSongs = async (platform, id) => {
    const requestId = ++loadRequestId
    loading.value = true

    try {
      let playlist
      if (platform === 'local') {
        playlist = localSongsData[id] || []
      } else {
        playlist = await fetchPlaylist(platform, id, bitrate.value)

        if (id === '8894040639' && platform === 'netease') {
          const specialMusicSongs = localSongsData.special_music || []
          playlist = [...playlist, ...specialMusicSongs]
        }
      }

      if (requestId !== loadRequestId) return null

      if (playlist.length > 0) {
        songs.value = playlist
        saveConfig(platform, id)
        metingConfig.value = { platform, id }
        return true
      }
    } catch (error) {
      if (requestId === loadRequestId) {
        console.error('Load meting songs error:', error)
      }
    } finally {
      if (requestId === loadRequestId) {
        loading.value = false
      }
    }
    return false
  }

  const loadSongs = async () => {
    const ok = await loadMetingSongs(metingConfig.value.platform, playlistId.value)
    if (import.meta.env.DEV && ok === false && !songs.value.length) {
      songs.value = localSongsData.special_music.map(song => ({ ...song, source: 'local' }))
    }
  }

  const updateMetingPlaylist = async (platform, id) => {
    await loadMetingSongs(platform, id)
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
    loadMetingSongs(platform.value, playlistId.value)
  }

  const applyCustomPlaylist = async (p, id) => {
    const ok = await loadMetingSongs(p, id)
    if (ok === null) return null
    if (!ok) return false
    setPlatform(p)
    setPlaylistId(id)
    return true
  }

  const resetToLocal = async () => {
    setPlatform('netease')
    resetPlaylistId()
    await loadMetingSongs('netease', DEFAULT_PLAYLIST_ID)
  }

  const addSongToQueue = (song, placement = 'end') => {
    const player = getAPlayerInstance()
    if (!song?.url || !player?.list?.add) return false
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
    player.list.add(queuedSong)

    if (placement === 'next' && oldLength > 0 && currentIndex >= 0) {
      const targetIndex = Math.min(currentIndex + 1, oldLength)
      const audios = player.list.audios

      if (player.options.order === 'list') {
        const added = audios.pop()
        audios.splice(targetIndex, 0, added)

        const parsedLyrics = player.lrc?.parsed
        if (Array.isArray(parsedLyrics)) {
          parsedLyrics.splice(Math.min(targetIndex, parsedLyrics.length), 0, undefined)
        }

        const listOl = player.template?.listOl
        if (listOl?.children?.length === audios.length) {
          const addedRow = listOl.children[oldLength]
          listOl.insertBefore(addedRow, listOl.children[targetIndex] || null)
          Array.from(listOl.children).forEach((row, index) => {
            const number = row.querySelector('.aplayer-list-index')
            if (number) number.textContent = String(index + 1)
          })
          player.template.listCurs = player.container.querySelectorAll('.aplayer-list-cur')
        }
      } else if (Array.isArray(player.randomOrder)) {
        // Keep audio indexes stable in shuffle mode; only move this index next.
        const order = player.randomOrder
        const addedPosition = order.indexOf(oldLength)
        if (addedPosition >= 0) order.splice(addedPosition, 1)
        const currentPosition = order.indexOf(currentIndex)
        order.splice(currentPosition + 1, 0, oldLength)
      }

      // Cancel any preloaded old-next track so crossfade follows the new queue.
      player.events.trigger('listswitch', { index: currentIndex })
    }

    songs.value = [...player.list.audios]
    return true
  }

  return {
    songs,
    loading,
    metingConfig,
    playlistId,
    platform,
    bitrate,
    customPlaylists,
    addCustomPlaylist,
    removeCustomPlaylist,
    loadSongs,
    updateMetingPlaylist,
    setPlaylistId,
    resetPlaylistId,
    setPlatform,
    setBitrate,
    applyCustomPlaylist,
    resetToLocal,
    addSongToQueue,
    DEFAULT_PLAYLIST_ID,
    PLATFORMS,
    BITRATE_OPTIONS
  }
}
