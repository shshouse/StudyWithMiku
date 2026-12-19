const cache = {
  videos: new Map(),
  audios: new Map(),
}

const getMedia = (type, tag, src) => {
  const entries = cache[type]
  if (entries.has(src)) return entries.get(src).promise

  const media = document.createElement(tag)
  let cancel
  const promise = new Promise((resolve, reject) => {
    const detachHandlers = () => {
      media.onloadeddata = null
      media.onerror = null
    }
    cancel = () => {
      detachHandlers()
      reject(new Error('Media cache cleared'))
    }
    media.onloadeddata = () => {
      detachHandlers()
      resolve(media)
    }
    media.onerror = (error) => {
      detachHandlers()
      entries.delete(src)
      reject(error)
    }
  })
  entries.set(src, { media, promise, cancel })
  media.preload = 'auto'
  media.src = src
  return promise
}

export const getVideo = src => getMedia('videos', 'video', src)
export const getAudio = src => getMedia('audios', 'audio', src)
export const preloadVideos = urls => Promise.all(urls.map(getVideo))
export const preloadAudios = urls => Promise.all(urls.map(getAudio))

export const clearCache = (type) => {
  const entries = cache[type]
  if (!entries) return
  entries.forEach(({ media, cancel }) => {
    cancel()
    media.pause?.()
    media.removeAttribute('src')
    media.load?.()
    media.remove?.()
  })
  entries.clear()
}
export const clearAllCache = () => {
  Object.keys(cache).forEach(clearCache)
}
