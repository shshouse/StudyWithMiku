/**
 * 从粘贴的分享链接或文本中提取歌单 ID，并按域名识别平台。
 *
 * 支持的格式：
 *   网易云   https://music.163.com/playlist?id=6957642654
 *            https://music.163.com/#/playlist?id=6957642654
 *            https://y.music.163.com/m/playlist?id=6957642654&userid=xxx
 *            分享文本：「分享歌单... https://163cn.tv/xxxx 」
 *   QQ音乐   https://y.qq.com/n/ryqq/playlist/7455666076
 *            https://y.qq.com/n/yqq/playlist/7455666076.html
 *            https://i.y.qq.com/n2/m/share/details/taoge.html?id=7455666076
 *            分享文本：「分享歌单... https://c6.y.qq.com/base/fcgi-bin/u?__=xxx 」
 *   Spotify  https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M
 *            https://open.spotify.com/intl-zh/playlist/37i9dQZF1DXcBWIGoYBM5M?si=xxx
 *            spotify:playlist:37i9dQZF1DXcBWIGoYBM5M
 *   B站收藏夹 https://space.bilibili.com/686127/favlist?fid=1052622027
 *            https://www.bilibili.com/medialist/detail/ml1052622027
 *            https://www.bilibili.com/list/ml1052622027
 *            ml1052622027
 *   纯数字   6957642654
 */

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

export const extractPlaylistId = (input) => {
  const raw = String(input || '').trim()
  if (!raw) return { id: '', platform: '', raw }

  let m = raw.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})/i)
  if (m) return { id: m[1], platform: 'spotify', raw }

  m = raw.match(/spotify:playlist:([A-Za-z0-9]{22})/i)
  if (m) return { id: m[1], platform: 'spotify', raw }

  // 裸 22 位 ID 必须含字母，避免误判纯数字串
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
