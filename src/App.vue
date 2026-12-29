<template>
  <div class="app-container" @mousemove="onMouseMove" @mouseleave="onMouseLeave">
    <video
      v-for="(slot, i) in videoSlots"
      :key="i"
      :ref="el => (videoEls[i] = el)"
      :class="['video-background', { show: i === shownSlot, 'video-background-focus-left-mobile': i === shownSlot && currentVideoName === '1.mp4' }]"
      :src="slot.src"
      autoplay
      muted
      loop
      playsinline
      webkit-playsinline
      preload="auto"
      @loadeddata="onVideoLoaded(i)"
      @error="onVideoError(i)"
      @stalled="onVideoStalled(i)"
    ></video>
    <div class="overlay" :style="{ background: `rgba(0, 0, 0, ${overlayOpacity})` }"></div>
    <div class="content" :class="{ hidden: !showControls }">
      <h1 class="title">Study With Miku</h1>
      <p class="subtitle">Love by SHSHOUSE</p>
    </div>
    <button class="switch-video-btn" @click="switchVideo" :class="{ hidden: !showControls }" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave" @touchstart="onUITouchStart" @touchend="onUITouchEnd">
      切换
    </button>
    
    <button class="fullscreen-btn" @click="toggleFullscreen" :class="{ hidden: !showControls }" @mouseenter="onUIMouseEnter" @mouseleave="onUIMouseLeave" @touchstart="onUITouchStart" @touchend="onUITouchEnd">
      {{ isFullscreen ? '退出全屏' : '全屏' }}
    </button>
    
    <!-- 番茄钟！＞﹏＜ -->
    <PomodoroTimer :showControls="showControls" />
    
    <!-- APlayer 播放器 -->
    <div id="aplayer" class="aplayer-container"></div>

    <transition name="fade">
      <div v-if="audioErrorToast" class="audio-error-toast">{{ audioErrorToast }}</div>
    </transition>
  </div>
</template>

<script setup>
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import { useFullscreen } from '@vueuse/core'
import 'aplayer/dist/APlayer.min.css'
import { preloadVideos } from './utils/cache.js'
import { setAPlayerInstance, setHoveringUI, isHoveringUI } from './utils/eventBus.js'
import { isListSwitchSuppressed, installAPlayerErrorGuard } from './utils/aplayerReset.js'
import { useMusic } from './composables/useMusic.js'
import { useCrossfade } from './composables/useCrossfade.js'
import { getVideoIndex, saveVideoIndex, getMusicIndex, saveMusicIndex } from './utils/userSettings.js'
import { installPlaylistSearch } from './utils/playlistSearch.js'
import PomodoroTimer from './components/PomodoroTimer.vue'

const APLAYER_SETTINGS_KEY = 'aplayer_settings'

const defaultAPlayerSettings = {
  volume: 1,
  loop: 'all',
  order: 'random',
  listFolded: false,
  lrcShow: true
}

const getAPlayerSettings = () => {
  try {
    const saved = localStorage.getItem(APLAYER_SETTINGS_KEY)
    if (saved) {
      return { ...defaultAPlayerSettings, ...JSON.parse(saved) }
    }
  } catch (e) {
    console.error('读取 APlayer 设置失败:', e)
  }
  return defaultAPlayerSettings
}

const saveAPlayerSettings = (settings) => {
  try {
    localStorage.setItem(APLAYER_SETTINGS_KEY, JSON.stringify(settings))
  } catch (e) {
    console.error('保存 APlayer 设置失败:', e)
  }
}

const { isFullscreen, toggle: useFullscreenToggle } = useFullscreen()

const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)

const toggleFullscreen = async () => {
  await useFullscreenToggle()
}
const showControls = ref(true)
const inactivityTimer = ref(null)

const startHideTimer = () => {
  if (inactivityTimer.value) {
    clearTimeout(inactivityTimer.value)
  }
  inactivityTimer.value = setTimeout(() => {
    if (!isHoveringUI.value) {
      showControls.value = false
      document.body.style.cursor = 'none'
    }
  }, 3000)
}

const onMouseMove = () => {
  showControls.value = true
  document.body.style.cursor = 'default'
  startHideTimer()
}

const onMouseLeave = () => {
  if (!isHoveringUI.value) {
    showControls.value = false
    document.body.style.cursor = 'none'
  }
}

const onUIMouseEnter = () => {
  isHoveringUI.value = true
  if (inactivityTimer.value) {
    clearTimeout(inactivityTimer.value)
  }
}

const onUIMouseLeave = () => {
  isHoveringUI.value = false
  startHideTimer()
}

const onUITouchStart = () => {
  isHoveringUI.value = true
  if (inactivityTimer.value) {
    clearTimeout(inactivityTimer.value)
  }
}

const onUITouchEnd = () => {
  isHoveringUI.value = false
  startHideTimer()
}

const videoEls = []
const video2Name = '2.mp4'

const videos = [
  '/1.mp4',
  `/${video2Name}`,
  '/3.mp4'
]

const savedVideoIndex = getVideoIndex()
const currentVideoIndex = ref(savedVideoIndex < videos.length ? savedVideoIndex : 0)
const videoSlots = ref([
  { src: videos[currentVideoIndex.value], ready: false },
  { src: '', ready: false }
])
const activeSlot = ref(0)
const shownSlot = ref(0)
const VIDEO_FADE_MS = 400
const currentVideoName = computed(() => {
  const src = videoSlots.value[activeSlot.value].src
  return src.split('/').pop()?.split('?')[0] || ''
})
let videoSwitching = false
let videoStalledTimer = null

const applyVideoSwitch = () => {
  if (videoSwitching) return
  videoSwitching = true
  const prevIdx = activeSlot.value
  const nextIdx = prevIdx === 0 ? 1 : 0
  const prevEl = videoEls[prevIdx]
  activeSlot.value = nextIdx
  shownSlot.value = -1
  setTimeout(() => {
    prevEl?.pause()
    shownSlot.value = nextIdx
    videoEls[nextIdx]?.play().catch(() => {})
    setTimeout(() => {
      videoSwitching = false
      const idle = videoSlots.value[activeSlot.value === 0 ? 1 : 0]
      const nextUrl = videos[(currentVideoIndex.value + 1) % videos.length]
      if (idle.src !== nextUrl) {
        idle.src = nextUrl
        idle.ready = false
      }
    }, VIDEO_FADE_MS)
  }, VIDEO_FADE_MS)
}

const switchVideo = () => {
  if (videoSwitching) return
  const nextIndex = (currentVideoIndex.value + 1) % videos.length
  currentVideoIndex.value = nextIndex
  saveVideoIndex(nextIndex)
  const nextUrl = videos[nextIndex]
  const idle = videoSlots.value[activeSlot.value === 0 ? 1 : 0]
  if (idle.src !== nextUrl) {
    idle.src = nextUrl
    idle.ready = false
  }
  if (idle.ready) applyVideoSwitch()
}

const aplayer = ref(null)
const aplayerInitialized = ref(false)
const { songs, loadSongs, loading, invalidateActiveImportSession } = useMusic()
const { setupCrossfade, cleanup: cleanupCrossfade } = useCrossfade()

const audioErrorToast = ref('')
let audioErrorToastTimer = null
const showAudioErrorToast = (text) => {
  audioErrorToast.value = text
  if (audioErrorToastTimer) clearTimeout(audioErrorToastTimer)
  audioErrorToastTimer = setTimeout(() => { audioErrorToast.value = '' }, 4000)
}

const getCurrentAudio = () => {
  const ap = aplayer.value
  if (!ap) return null
  const index = ap.list?.index ?? 0
  return ap.list?.audios?.[index] || songs.value[index] || null
}

const getArtworkType = (src) => {
  if (!src) return undefined
  const pathname = src.split('?')[0].toLowerCase()
  if (pathname.endsWith('.png')) return 'image/png'
  if (pathname.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

const getAbsoluteUrl = (relativeUrl) => {
  if (!relativeUrl) return ''
  if (relativeUrl.startsWith('http://') || relativeUrl.startsWith('https://')) {
    return relativeUrl
  }
  try {
    return new URL(relativeUrl, window.location.origin).href
  } catch (e) {
    return relativeUrl
  }
}

const updateMediaSessionMetadata = () => {
  if (!('mediaSession' in navigator) || !('MediaMetadata' in window)) return
  const audio = getCurrentAudio()
  if (!audio) return
  
  const artwork = []
  if (audio.cover) {
    const absoluteCoverUrl = getAbsoluteUrl(audio.cover)
    const artworkType = getArtworkType(absoluteCoverUrl)
    artwork.push(
      { src: absoluteCoverUrl, sizes: '96x96', type: artworkType },
      { src: absoluteCoverUrl, sizes: '128x128', type: artworkType },
      { src: absoluteCoverUrl, sizes: '256x256', type: artworkType },
      { src: absoluteCoverUrl, sizes: '512x512', type: artworkType }
    )
  }
  
  navigator.mediaSession.metadata = new MediaMetadata({
    title: audio.name || 'Study With Miku',
    artist: audio.artist || 'Miku',
    album: 'Study With Miku',
    artwork
  })
}

const updateMediaSessionPlaybackState = () => {
  if (!('mediaSession' in navigator) || !aplayer.value?.audio) return
  navigator.mediaSession.playbackState = aplayer.value.audio.paused ? 'paused' : 'playing'
}

const updateMediaSessionPositionState = () => {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return
  const audio = aplayer.value?.audio
  if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
  const position = Math.min(Math.max(audio.currentTime || 0, 0), audio.duration)
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position
    })
  } catch (e) { }
}

const syncMediaSession = (includeMetadata = false) => {
  if (includeMetadata) updateMediaSessionMetadata()
  updateMediaSessionPlaybackState()
  updateMediaSessionPositionState()
}

let lastMediaSessionSyncAt = 0
const syncMediaSessionThrottled = () => {
  const now = Date.now()
  if (now - lastMediaSessionSyncAt < 15000) return
  lastMediaSessionSyncAt = now
  syncMediaSession()
}

const handleMediaSessionVisibilityChange = () => {
  if (document.visibilityState === 'visible') syncMediaSession(true)
}

const onVideoLoaded = (slotIndex) => {
  const slot = videoSlots.value[slotIndex]
  slot.ready = true
  if (slotIndex !== activeSlot.value) {
    if (slot.src === videos[currentVideoIndex.value]) {
      applyVideoSwitch()
    } else {
      videoEls[slotIndex]?.pause()
    }
    return
  }
  if (videoStalledTimer) { clearTimeout(videoStalledTimer); videoStalledTimer = null }
  const video = videoEls[slotIndex]
  if (video) {
    video.play().catch(() => {})
    videoStalledTimer = setTimeout(() => {
      if (video && video.currentTime < 0.5) {
        console.warn('视频播放异常，自动切换')
        switchVideo()
      }
    }, 3000)
  }
}
const onVideoError = (slotIndex) => {
  const slot = videoSlots.value[slotIndex]
  if (!slot.src) return
  slot.ready = false
  if (slotIndex === activeSlot.value) {
    console.error('当前背景加载失败，切换到下一个')
    switchVideo()
  } else {
    console.error('预载的背景加载失败，清空待重试')
    slot.src = ''
  }
}
const onVideoStalled = (slotIndex) => {
  const video = videoEls[slotIndex]
  if (slotIndex !== activeSlot.value || !video || video.currentTime >= 0.5) return
  console.warn('视频卡住，尝试切换')
  setTimeout(() => {
    const el = videoEls[slotIndex]
    if (el && el.currentTime < 0.5 && slotIndex === activeSlot.value) switchVideo()
  }, 5000)
}

watch(showControls, (newValue) => {
  if (aplayer.value && aplayerInitialized.value) {
    const playerElement = document.getElementById('aplayer')
    if (playerElement) {
      if (newValue) {
        playerElement.classList.remove('lrc-only')
        playerElement.style.pointerEvents = 'auto'
      } else {
        if (isMobile) {
          try { aplayer.value.list.hide() } catch (e) {}
        }
        playerElement.classList.add('lrc-only')
        playerElement.style.pointerEvents = 'none'
      }
    }
  }
})

onMounted(() => {
  const preloadAllVideos = async () => {
    try {
      await preloadVideos(videos.filter(u => u !== videoSlots.value[0].src))
    } catch (error) {
      console.error('视频预加载失败:', error)
    }
  }
  let APlayerCtor = null
  const loadAPlayer = async () => {
    try {
      if (!APlayerCtor) {
        const mod = await import('aplayer')
        APlayerCtor = mod.default
      }
      await initAPlayer()
    } catch (error) {
      console.error('加载 APlayer 资源失败:', error)
    }
  }
  
  const initAPlayer = async () => {
    const savedMusicIndex = getMusicIndex()
    const savedSettings = getAPlayerSettings()
    
    aplayer.value = new APlayerCtor({
      container: document.getElementById('aplayer'),
      fixed: true,
      autoplay: false,
      audio: [],
      lrcType: 3,
      theme: '#2980b9',
      loop: savedSettings.loop,
      order: savedSettings.order,
      preload: 'auto',
      volume: savedSettings.volume,
      mutex: false,
      listFolded: savedSettings.listFolded,
      listMaxHeight: '200px',
      width: '300px'
    })

    // 在 APlayer 的播放列表顶部加一个「歌单内搜索」输入框
    installPlaylistSearch(aplayer.value)

    aplayer.value.on('listswitch', (e) => {
      if (isListSwitchSuppressed(aplayer.value)) return
      saveMusicIndex(e.index)
      syncMediaSession(true)
    })
    installAPlayerErrorGuard(aplayer.value, {
      onErrorToast: showAudioErrorToast,
      onCircuitBreak: invalidateActiveImportSession,
    })
    aplayer.value.on('noticeshow', () => {
      const noticeEl = document.querySelector('#aplayer .aplayer-notice')
      if (noticeEl && (noticeEl.textContent || '').includes('audio error')) {
        noticeEl.textContent = '音频加载失败…'
      }
    })
    aplayer.value.on('play', () => {
      syncMediaSession(true)
    })
    aplayer.value.on('pause', () => {
      syncMediaSession()
    })
    aplayer.value.on('timeupdate', syncMediaSessionThrottled)
    
    const currentSettings = { ...savedSettings }
    aplayer.value.on('volumechange', () => {
      if (Date.now() < (aplayer.value._mikuSuppressVolumeSaveUntil || 0)) return
      currentSettings.volume = aplayer.value.audio.volume
      saveAPlayerSettings(currentSettings)
    })
   aplayer.value.on('listshow', () => {
      currentSettings.listFolded = false
      saveAPlayerSettings(currentSettings)
    })
    aplayer.value.on('listhide', () => {
      currentSettings.listFolded = true
      saveAPlayerSettings(currentSettings)
    })
    const saveModesAfterTick = () => {
      setTimeout(() => {
        if (!aplayer.value || !aplayer.value.options) return
        currentSettings.loop = aplayer.value.options.loop
        currentSettings.order = aplayer.value.options.order
        saveAPlayerSettings(currentSettings)
      }, 50)
    }
    const saveLrcState = () => {
      setTimeout(() => {
        if (!aplayer.value) return
        const lrcWrap = document.querySelector('.aplayer-lrc')
        const lrcButton = document.querySelector('.aplayer-icon-lrc')
        const isHidden = lrcWrap?.classList.contains('aplayer-lrc-hide') || lrcButton?.classList.contains('aplayer-icon-lrc-inactivity')
        currentSettings.lrcShow = !isHidden
        saveAPlayerSettings(currentSettings)
      }, 50)
    }
    
    const playerElement = document.getElementById('aplayer')
    if (playerElement) {
      playerElement.style.transition = 'opacity 0.3s ease'
      playerElement.style.pointerEvents = 'auto'
      playerElement.addEventListener('mouseenter', onUIMouseEnter)
      playerElement.addEventListener('mouseleave', onUIMouseLeave)
      playerElement.addEventListener('touchstart', onUITouchStart)
      playerElement.addEventListener('touchend', onUITouchEnd)

      const loopBtn = playerElement.querySelector('.aplayer-icon-loop')
      const orderBtn = playerElement.querySelector('.aplayer-icon-order')
      const lrcBtn = playerElement.querySelector('.aplayer-icon-lrc')
      if (loopBtn) loopBtn.addEventListener('click', saveModesAfterTick)
      if (orderBtn) orderBtn.addEventListener('click', saveModesAfterTick)
      if (lrcBtn) lrcBtn.addEventListener('click', saveLrcState)
    }
    aplayerInitialized.value = true
    setAPlayerInstance(aplayer.value)
    setupCrossfade(aplayer.value, () => syncMediaSession(true))
    syncMediaSession(true)

    const revealPlayer = () => {
      if (playerElement) playerElement.style.opacity = '1'
    }
    const revealTimer = setTimeout(revealPlayer, 1200)

    loadSongs().then((loaded) => {
      clearTimeout(revealTimer)
      if (!aplayer.value) return
      if (loaded === true && aplayer.value.list.audios.length === 0 && songs.value.length > 0) {
        aplayer.value.list.add(songs.value)
        if (savedMusicIndex > 0 && savedMusicIndex < songs.value.length) {
          aplayer.value.list.switch(savedMusicIndex)
        }
        syncMediaSession(true)
      }
      revealPlayer()
    })

    if (!savedSettings.lrcShow) {
      const lrcButton = document.querySelector('.aplayer-icon-lrc')
      if (lrcButton) {
        lrcButton.classList.add('aplayer-icon-lrc-inactivity')
      }
      if (aplayer.value.lrc) {
        aplayer.value.lrc.hide()
      }
    }
    
    const handleMediaKeys = (e) => {
      if (!aplayer.value) return
      const activeElement = document.activeElement
      const isInput = activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA' || activeElement.isContentEditable
      if (e.key === 'MediaTrackNext' || e.code === 'MediaTrackNext') {
        e.preventDefault()
        aplayer.value.skipForward()
      } else if (e.key === 'MediaTrackPrevious' || e.code === 'MediaTrackPrevious') {
        e.preventDefault()
        aplayer.value.skipBack()
      } else if (e.key === 'MediaPlayPause' || e.code === 'MediaPlayPause') {
        e.preventDefault()
        aplayer.value.toggle()
      } else if (e.code === 'Space' && !isInput) {
        e.preventDefault()
        aplayer.value.toggle()
      }
    }
    window.addEventListener('keydown', handleMediaKeys)
    
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        aplayer.value?.skipForward()
        setTimeout(() => syncMediaSession(true), 0)
      })
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        aplayer.value?.skipBack()
        setTimeout(() => syncMediaSession(true), 0)
      })
      navigator.mediaSession.setActionHandler('play', () => {
        aplayer.value?.play()
        setTimeout(() => syncMediaSession(true), 0)
      })
      navigator.mediaSession.setActionHandler('pause', () => {
        aplayer.value?.pause()
        setTimeout(() => syncMediaSession(), 0)
      })
    }
  }
  document.addEventListener('visibilitychange', handleMediaSessionVisibilityChange)
  preloadAllVideos()
  loadAPlayer()
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleMediaSessionVisibilityChange)
  if (aplayer.value) {
    cleanupCrossfade(aplayer.value)
    aplayer.value.destroy()
  }
})
</script>

<style scoped>
.app-container {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.5s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.video-background {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: 1;
  opacity: 0;
  transition: opacity 0.4s ease;
}

.video-background.show {
  opacity: 1;
}

.overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0, 0, 0, 0.3);
  z-index: 2;
}

.content {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  text-align: center;
  color: white;
  z-index: 3;
  transition: opacity 0.3s ease;
}

.content.hidden {
  opacity: 0;
  pointer-events: none;
}

.title {
  font-size: clamp(1.5rem, 5vw, 3rem);
  margin-bottom: 1rem;
  text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5);
  white-space: nowrap;
}

.subtitle {
  font-size: clamp(0.85rem, 2vw, 1.2rem);
  text-shadow: 1px 1px 2px rgba(0, 0, 0, 0.5);
}

.switch-video-btn {
  position: absolute;
  top: 20px;
  left: 20px;
  background: rgba(0, 0, 0, 0.5);
  color: white;
  border: none;
  padding: 10px 15px;
  border-radius: 5px;
  cursor: pointer;
  z-index: 1000;
  transition: opacity 0.3s ease;
}

.switch-video-btn.hidden {
  opacity: 0;
  pointer-events: none;
}

.fullscreen-btn {
  position: absolute;
  top: 20px;
  right: 20px;
  background: rgba(0, 0, 0, 0.5);
  color: white;
  border: none;
  padding: 10px 15px;
  border-radius: 5px;
  cursor: pointer;
  z-index: 1000;
  transition: opacity 0.3s ease;
}

.fullscreen-btn.hidden {
  opacity: 0;
  pointer-events: none;
}

.aplayer-container {
  transition: opacity 0.3s ease;
  opacity: 0;
}

.audio-error-toast {
  position: fixed;
  top: 80px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9999;
  padding: 10px 20px;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  font-size: 14px;
  border-radius: 8px;
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
  pointer-events: none;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.aplayer-container.hidden {
  opacity: 0;
  pointer-events: none;
}

.album-selector {
  position: absolute;
  top: 20px;
  left: 20px;
  z-index: 1000;
  transition: opacity 0.3s ease;
}

.album-selector.hidden {
  opacity: 0;
  pointer-events: none;
}

.album-selector select {
  background: rgba(0, 0, 0, 0.5);
  color: white;
  border: 1px solid rgba(255, 255, 255, 0.3);
  padding: 8px 12px;
  border-radius: 5px;
  font-size: 14px;
}

.album-selector select option {
  background: #333;
  color: white;
}

@media (max-width: 490px) {
  .fullscreen-btn {
    position: fixed;
    top: auto;
    bottom: 73px;
    left: 20px;
    right: auto;
    z-index: 4;
  }

  .switch-video-btn {
    position: fixed;
    top: auto;
    bottom: 116px;
    left: 20px;
    right: auto;
    z-index: 4;
  }
}

@media (hover: none) and (pointer: coarse) and (orientation: landscape) and (max-width: 1024px) {
  .fullscreen-btn {
    position: fixed;
    top: 20px;
    top: calc(20px + env(safe-area-inset-top));
    bottom: auto;
    left: 20px;
    left: calc(20px + env(safe-area-inset-left));
    right: auto;
  }

  .switch-video-btn {
    position: fixed;
    top: 68px;
    top: calc(68px + env(safe-area-inset-top));
    bottom: auto;
    left: 20px;
    left: calc(20px + env(safe-area-inset-left));
    right: auto;
  }
}

</style>


<style>
.aplayer-info {
  padding: 14px 7px 0 10px;
}

.aplayer-music {
  flex-grow: 1;
  overflow: visible;
  cursor: pointer;
  position: relative;
  height: 20px;
}

.aplayer-title {
  font-size: 14px;
  display: inline-block;
  white-space: nowrap;
  animation: aplayer-title-scroll 15s linear infinite;
  padding-right: 20px;
}

.aplayer-author {
  font-size: 12px;
  color: #666;
  display: inline-block;
  white-space: nowrap;
  animation: aplayer-author-scroll 15s linear infinite;
  padding-right: 20px;
}

@keyframes aplayer-title-scroll {
  0% {
    transform: translateX(0);
  }
  100% {
    transform: translateX(-100%);
  }
}

@keyframes aplayer-author-scroll {
  0% {
    transform: translateX(0);
  }
  100% {
    transform: translateX(-100%);
  }
}

.aplayer-music:hover .aplayer-title,
.aplayer-music:hover .aplayer-author {
  animation-play-state: running;
}

.aplayer-title,
.aplayer-author {
  animation-play-state: paused;
}

.aplayer-lrc {
  margin-bottom: 10px;
  height: 46px;
  overflow: hidden;
}

.aplayer-lrc-contents p {
  font-size: 14px !important;
  font-weight: 500 !important;
  color: #fff !important;
  opacity: 0.5;
  filter: blur(0.6px);
  transition: all 0.3s ease !important;
  line-height: 20px !important;
  margin: 0 !important;
  padding: 0 !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6) !important;
}

.aplayer-lrc-contents p.aplayer-lrc-current {
  opacity: 1;
  filter: blur(0);
  font-size: 16px !important;
  color: #39c5bb !important;
}

#aplayer.lrc-only,
#aplayer.lrc-only .aplayer,
#aplayer.lrc-only .aplayer-body,
#aplayer.lrc-only .aplayer-info {
  background: transparent !important;
  box-shadow: none !important;
  border: none !important;
}
#aplayer.lrc-only .aplayer-pic,
#aplayer.lrc-only .aplayer-info .aplayer-music,
#aplayer.lrc-only .aplayer-controller,
#aplayer.lrc-only .aplayer-list,
#aplayer.lrc-only .aplayer-miniswitcher,
#aplayer.lrc-only .aplayer-notice {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: opacity 0.3s ease;
}
#aplayer.lrc-only .aplayer-lrc {
  opacity: 1 !important;
  transition: opacity 0.3s ease;
}

/* 歌单搜索栏（插在 APlayer 播放列表顶部，由 utils/playlistSearch.js 注入） */
.miku-playlist-search {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 6px 8px;
  box-sizing: border-box;
  background: #fff;
  border-bottom: 1px solid #e9e9e9;
  cursor: default;
}

.miku-playlist-search-input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 1px solid #ddd;
  border-radius: 12px;
  background: #f7f7f7;
  color: #333;
  font-size: 12px;
  outline: none;
}

.miku-playlist-search-input:focus {
  border-color: #2980b9;
  background: #fff;
}

.miku-playlist-search-input::placeholder {
  color: #aaa;
}

.miku-playlist-search-count {
  flex-shrink: 0;
  color: #999;
  font-size: 10px;
  white-space: nowrap;
}

.miku-playlist-search-clear {
  padding: 0 2px;
  border: none;
  background: none;
  color: #999;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  display: none;
}

.miku-playlist-search-clear:hover {
  color: #666;
}

</style>

