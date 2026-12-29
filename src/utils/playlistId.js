const PLATFORM_HOSTS = [
  { platform: 'netease', test: /(^|\.)(music\.163\.com|163cn\.tv|163\.com)$/i },
  { platform: 'tencent', test: /(^|\.)(y\.qq\.com|qq\.com|qqmusic\.qq\.com)$/i },
  { platform: 'spotify', test: /(^|\.)(open\.)?spotify\.com$/i },
  { platform: 'bilibili', test: /(^|\.)(bilibili\.com|b23\.tv)$/i },
]

const detectPlatform = (text) => {
  const m = String(text || '').match(/https?:\/\/([^/\s?#]+)/i)
  if (!m) return ''
  const host = m[1].toLowerCase()
  const hit = PLATFORM_HOSTS.find((item) => item.test.test(host))
  return hit ? hit.platform : ''
}

const isPlainId = (value) => /^\d{5,20}$/.test(value)

const isNonPlaylistLink = (raw) => {
  // 只检查路径（含网易云的 #/ 路由），不误判分享参数中的用户或单曲信息。
  const link = raw.match(/https?:\/\/[^\s]+/i)?.[0]
  if (!link) return false
  const [path, hash] = link.split('#')
  const otherRoute = /\/(?:song(?:detail|info)?|album(?:detail)?|user|artist|singer|profile|mv|video|djradio|program)(?:\.html?)?(?:\/|$)/i
  return otherRoute.test(path.split('?')[0]) || otherRoute.test(hash?.split('?')[0] || '')
}

export const extractPlaylistId = (input) => {
  const raw = String(input || '').trim()
  if (!raw) return { id: '', platform: '', raw }

  let m = raw.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})/i)
  if (m) return { id: m[1], platform: 'spotify', raw }

  m = raw.match(/spotify:playlist:([A-Za-z0-9]{22})/i)
  if (m) return { id: m[1], platform: 'spotify', raw }

  if (/^(?=.*[A-Za-z])[A-Za-z0-9]{22}$/.test(raw)) {
    return { id: raw, platform: 'spotify', raw }
  }

  const platform = detectPlatform(raw)
  if (platform === 'spotify') {
    return { id: '', platform: 'spotify', raw }
  }

  if (platform === 'bilibili' || /^ml\d{1,20}$/i.test(raw)) {
    if (/https?:\/\/(?:www\.)?b23\.tv\//i.test(raw)) {
      return { id: '', platform: 'bilibili', raw }
    }
    m = raw.match(/[?&#]fid=(\d{1,20})/i)
      || raw.match(/\/medialist\/detail\/ml(\d{1,20})/i)
      || raw.match(/\/list\/ml(\d{1,20})/i)
      || raw.match(/^ml(\d{1,20})$/i)
    if (m) return { id: m[1], platform: 'bilibili', raw }
    if (platform === 'bilibili') return { id: '', platform: 'bilibili', raw }
  }

  if (isPlainId(raw)) return { id: raw, platform: '', raw }

  if ((platform === 'netease' || platform === 'tencent') && isNonPlaylistLink(raw)) {
    return { id: '', platform, raw }
  }

  m = raw.match(/[?&#]id=(\d{5,20})/i)
  if (m) return { id: m[1], platform, raw }

  m = raw.match(/\/playlist\/(\d{5,20})/i)
  if (m) return { id: m[1], platform, raw }

  m = raw.match(/[?&#]disstid=(\d{5,20})/i)
  if (m) return { id: m[1], platform, raw }

  const all = raw.match(/\d{6,20}/g)
  if (all && all.length) return { id: all[all.length - 1], platform, raw }

  return { id: '', platform, raw }
}
