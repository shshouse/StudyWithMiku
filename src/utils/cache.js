const cache = {
  videos: new Map(),
}

export const getVideo = (src) => {
  return new Promise((resolve, reject) => {
    if (cache.videos.has(src)) {
      resolve(cache.videos.get(src))
      return
    }

    const video = document.createElement('video')
    video.src = src
    video.preload = 'auto'
    video.onloadeddata = () => {
      cache.videos.set(src, video)
      resolve(video)
    }
    video.onerror = reject
  })
}

export const preloadVideos = (urls) => Promise.all(urls.map(url => getVideo(url)))
