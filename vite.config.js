import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

const analyticsPlugin = () => {
  return {
    name: 'analytics-injector',
    transformIndexHtml: (html) => {
      const analyticsId = process.env.VITE_ANALYTICS_ID
      const analyticsUrl = process.env.VITE_ANALYTICS_URL
      if (!analyticsId || !analyticsUrl) return html
      const scriptTag = `<script defer src="${analyticsUrl}" data-website-id="${analyticsId}"></script>`
      return html.replace('</head>', `${scriptTag}</head>`)
    }
  }
}

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'local-music-api',
      configureServer(server) {
        server.middlewares.use('/api/music', async (req, res) => {
          const requestUrl = new URL(req.url, 'http://localhost')
          const params = requestUrl.searchParams
          const route = requestUrl.pathname
          const keyword = (params.get('keywords') || params.get('s') || '').trim()
          const id = params.get('id') || ''
          const sendJson = (status, data) => {
            res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            res.end(JSON.stringify(data))
          }
          try {
            if (req.method !== 'GET') return sendJson(405, { error: 'method_not_allowed' })
            if (route === '/search') {
              if (!keyword || keyword.length > 80) return sendJson(400, { error: 'invalid_keyword' })
              const source = params.get('source') || 'netease'
              const server = source === 'qq' ? 'tencent' : source
              if (['netease', 'tencent', 'kugou'].includes(server)) {
                try {
                  const url = new URL('https://api.qijieya.cn/meting/')
                  url.search = new URLSearchParams({ server, type: 'search', id: keyword, limit: '20' })
                  const upstream = await fetch(url, { signal: AbortSignal.timeout(7000) })
                  if (upstream.ok) {
                    const data = await upstream.json()
                    if (Array.isArray(data) && data.length > 0) {
                      res.setHeader('X-Search-Source', url.hostname)
                      return sendJson(200, data)
                    }
                  }
                } catch { /* try the NetEase fallback below */ }
              }
              if (server === 'netease') {
                try {
                  const url = new URL('https://music.api.yezau.com/search')
                  url.search = new URLSearchParams({ keywords: keyword })
                  const upstream = await fetch(url, { signal: AbortSignal.timeout(7000) })
                  if (upstream.ok) {
                    const data = await upstream.json()
                    if (data.code === 200 && Array.isArray(data.result?.songs)) {
                      res.setHeader('X-Search-Source', url.hostname)
                      return sendJson(200, data)
                    }
                  }
                } catch { /* return a stable error below */ }
              }
              return sendJson(502, { error: 'search_unavailable' })
            }

            if (!/^\d{5,20}$/.test(id)) return sendJson(400, { error: 'invalid_id' })
            if (route === '/playlist' || route === '/playlist-name') {
              const upstream = await fetch(`https://music.api.yezau.com/playlist/detail?id=${encodeURIComponent(id)}`, {
                signal: AbortSignal.timeout(9000),
              })
              if (!upstream.ok) return sendJson(502, { error: 'playlist_unavailable' })
              const data = await upstream.json()
              const playlist = data.playlist
              if (data.code !== 200 || !Array.isArray(playlist?.tracks)) return sendJson(404, { error: 'playlist_not_found' })
              if (route === '/playlist-name') return sendJson(200, { name: playlist.name || '' })
              const songs = playlist.tracks.filter(song => Number.isSafeInteger(song.id)).map(song => ({
                name: song.name || '',
                artist: (song.ar || []).map(artist => artist.name).join(' / '),
                url: `/api/music/url?id=${song.id}`,
                lrc: `/api/music/lyric?id=${song.id}`,
                cover: /^https?:\/\/[^/]+\.music\.126\.net\//.test(song.al?.picUrl || '')
                  ? song.al.picUrl.replace(/^http:/, 'https:') : '',
                source: 'netease',
                sourceId: String(song.id),
              }))
              return sendJson(200, { name: playlist.name || '', songs })
            }

            if (route === '/url') {
              const upstream = await fetch(`https://music.api.yezau.com/song/url?id=${encodeURIComponent(id)}`, {
                signal: AbortSignal.timeout(7000),
              })
              if (!upstream.ok) return sendJson(502, { error: 'audio_unavailable' })
              const data = await upstream.json()
              const mediaUrl = data.data?.[0]?.url
              if (data.code !== 200 || !mediaUrl || !/^https?:\/\//.test(mediaUrl)) return sendJson(404, { error: 'audio_unavailable' })
              res.writeHead(302, { Location: mediaUrl, 'Cache-Control': 'no-store' })
              return res.end()
            }

            if (route === '/lyric') {
              const upstream = await fetch(`https://music.api.yezau.com/lyric?id=${encodeURIComponent(id)}`, {
                signal: AbortSignal.timeout(7000),
              })
              if (!upstream.ok) return res.writeHead(502).end()
              const data = await upstream.json()
              res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
              return res.end(data.lrc?.lyric || '')
            }
            return sendJson(404, { error: 'not_found' })
          } catch (error) {
            return sendJson(502, { error: 'upstream_unavailable' })
          }
        })
      },
    },
    analyticsPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'robots.txt', '*.mp3', '*.mp4'],
      manifest: {
        name: 'Study With Miku - 初音未来主题自习室',
        short_name: 'Study With Miku',
        description: '在悠闲的音乐里和初音一起学习吧，沉浸式学习陪伴网站',
        theme_color: '#39c5bb',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        lang: 'zh-CN',
        categories: ['education', 'productivity'],
        icons: [
          {
            src: '/web-app-manifest-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/web-app-manifest-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/web-app-manifest-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: '/web-app-manifest-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,mp3}'],
        maximumFileSizeToCacheInBytes: 100 * 1024 * 1024,
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: /\.mp4$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'video-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 30
              }
            }
          }
        ]
      }
    })
  ],
  base: process.env.NODE_ENV === 'production' ? './' : '/',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      output: {
        manualChunks: undefined
      }
    }
  },
  server: {
    port: 3000
  },
  publicDir: 'public',
  assetsInclude: ['**/*.mp4', '**/*.webm', '**/*.ogg'],
  optimizeDeps: {
    include: ['vue']
  }
})