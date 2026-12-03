const WIDTH = 1080
const PADDING = 72
const BASE_BG = '#0c1516'
const TEXT = '#f4f8f8'
const MUTED = 'rgba(244, 248, 248, 0.62)'
const FAINT = 'rgba(244, 248, 248, 0.52)'
const ACCENT = '#3fd0c6'
const DIVIDER = 'rgba(255, 255, 255, 0.14)'
const FONT = '"PingFang SC", "Noto Sans SC", "MiSans", "HarmonyOS Sans SC", "Source Han Sans SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif'
const TITLE_FONT = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif'
const BACKGROUNDS = [
  '/update/miku16.jpg',
  '/update/miku17.jpg',
  '/update/miku12.jpg',
  '/update/miku13.jpg',
  '/update/miku14.jpg',
  '/update/miku15.jpg',
  '/update/miku9.jpg',
  '/update/miku11.jpg',
  '/update/miku4.jpg',
  '/update/miku7.jpg',
  '/update/miku10.jpg',
]

const DAY_MS = 86400000
const CAP_SECONDS = 86400

const pad2 = (n) => String(n).padStart(2, '0')

export const toDateKey = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`

const parseDateKey = (key) => {
  const [y, m, d] = String(key).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

const dayDiff = (a, b) => Math.round((parseDateKey(a) - parseDateKey(b)) / DAY_MS)

const inRange = (key, start, end) => key >= start && key <= end

// 多端同时计时会让单日记录远超 24 小时，累计前统一截断
const capSeconds = (seconds) => Math.min(Math.max(0, Number(seconds) || 0), CAP_SECONDS)

const formatHours = (seconds) => Math.round(seconds / 3600)

const getLongestStreak = (dates) => {
  const sorted = [...new Set(dates)].sort()
  if (!sorted.length) return { days: 0, start: '', end: '' }

  let best = { days: 1, start: sorted[0], end: sorted[0] }
  let runStart = sorted[0]
  let prev = sorted[0]

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]
    if (dayDiff(current, prev) === 1) {
      prev = current
      continue
    }
    const days = dayDiff(prev, runStart) + 1
    if (days > best.days) best = { days, start: runStart, end: prev }
    runStart = current
    prev = current
  }

  const days = dayDiff(prev, runStart) + 1
  if (days > best.days) best = { days, start: runStart, end: prev }
  return best
}

const findPercentile = (value, percentileTable) => {
  if (!Array.isArray(percentileTable) || !percentileTable.length) return null
  if (value >= percentileTable[percentileTable.length - 1]) return 100
  if (value <= percentileTable[0]) return 0

  let low = 0
  let high = percentileTable.length - 1
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (percentileTable[mid] <= value) low = mid + 1
    else high = mid
  }
  return Math.max(0, Math.min(99, low - 1))
}

const HEAT_COLORS = [
  'rgba(255, 255, 255, 0.08)',
  'rgba(57, 197, 187, 0.34)',
  'rgba(57, 197, 187, 0.58)',
  'rgba(46, 204, 113, 0.72)',
  'rgba(46, 204, 113, 0.92)',
]

export const heatLevel = (seconds) => {
  if (!seconds) return 0
  if (seconds < 3600) return 1
  if (seconds < 7200) return 2
  if (seconds < 14400) return 3
  return 4
}

export const defaultRange = (now = new Date()) => {
  const end = new Date(now)
  const start = new Date(now)
  start.setDate(start.getDate() - 364)
  return { start: toDateKey(start), end: toDateKey(end) }
}

export const buildYearlyReport = ({
  dailyLog,
  plans,
  todos,
  stats,
  chat,
  snapshot,
  siteInfo,
  nickname,
  start,
  end,
}) => {
  const window = start && end ? { start, end } : defaultRange()

  const entries = Object.entries(dailyLog || {})
    .filter(([date]) => inRange(date, window.start, window.end))
    .map(([date, log]) => ({
      date,
      seconds: capSeconds(log?.studyTime),
      pomodoros: Number(log?.pomodoros) || 0,
    }))

  const activeDates = entries.filter(item => item.seconds > 0).map(item => item.date).sort()
  const totalSeconds = entries.reduce((sum, item) => sum + item.seconds, 0)
  const totalPomodoros = entries.reduce((sum, item) => sum + item.pomodoros, 0)

  const busiestDay = entries.reduce(
    (best, item) => (item.seconds > best.seconds ? item : best),
    { date: '', seconds: 0, pomodoros: 0 }
  )

  const planItems = Object.entries(plans || {})
    .filter(([date]) => inRange(date, window.start, window.end))
    .flatMap(([, list]) => (Array.isArray(list) ? list : []))

  const chats = chat || {}
  const totalHours = formatHours(totalSeconds)

  return {
    range: window,
    nickname: nickname || '',
    siteDays: siteInfo?.days ?? 0,
    totalSeconds,
    totalHours,
    totalPomodoros,
    activeDays: activeDates.length,
    longestStreak: getLongestStreak(activeDates),
    busiestDay,
    days: Object.fromEntries(entries.map(item => [item.date, item.seconds])),
    plans: { total: planItems.length, done: planItems.filter(item => item?.done).length },
    todos: {
      total: Array.isArray(todos) ? todos.length : 0,
      done: (Array.isArray(todos) ? todos : []).filter(item => item?.completed).length,
    },
    lifetime: {
      totalHours: formatHours(stats?.totalStudyTime),
      totalPomodoros: Number(stats?.totalPomodoros) || 0,
    },
    chat: {
      messages: Number(chats.messages) || 0,
      stickers: Number(chats.stickers) || 0,
      topSticker: chats.topSticker || null,
      daysTogether: Number(chats.daysTogether) || 0,
    },
    site: {
      learners: Number(snapshot?.learners) || 0,
      totalHours: Number(snapshot?.totalHours) || 0,
      hoursPercentile: findPercentile(totalHours, snapshot?.hoursPercentile),
    },
  }
}

const formatNumber = (value) => Math.round(Number(value) || 0).toLocaleString('zh-CN')

const formatDate = (key) => {
  const [y, m, d] = String(key).split('-')
  return y && m && d ? `${y}.${m}.${d}` : ''
}

const setFont = (ctx, weight, size, family = FONT) => {
  ctx.font = `${weight} ${size}px ${family}`
}

const drawText = (ctx, text, x, y, { weight = 400, size = 30, color = TEXT, align = 'left', spacing = '0px', family = FONT } = {}) => {
  setFont(ctx, weight, size, family)
  ctx.letterSpacing = spacing
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.fillText(String(text), x, y)
  ctx.letterSpacing = '0px'
}

const wrapText = (ctx, text, maxWidth, size, weight = 400) => {
  setFont(ctx, weight, size)
  const lines = []
  let line = ''
  for (const char of [...String(text)]) {
    if (ctx.measureText(line + char).width > maxWidth && line) {
      lines.push(line)
      line = char
    } else {
      line += char
    }
  }
  if (line) lines.push(line)
  return lines
}

const loadImage = (src, timeoutMs = 12000) => new Promise((resolve) => {
  if (!src) return resolve(null)
  const image = new Image()
  const timer = setTimeout(() => resolve(null), timeoutMs)
  const done = (value) => {
    clearTimeout(timer)
    resolve(value)
  }
  image.crossOrigin = 'anonymous'
  image.onload = () => done(image)
  image.onerror = () => done(null)
  image.src = src
})

const drawCover = (ctx, image, width, height) => {
  const scale = Math.max(width / image.width, height / image.height)
  const w = image.width * scale
  const h = image.height * scale
  ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
}

const drawBackground = (ctx, image, width, height) => {
  ctx.fillStyle = BASE_BG
  ctx.fillRect(0, 0, width, height)

  if (image) {
    ctx.save()
    ctx.globalAlpha = 0.55
    drawCover(ctx, image, width, height)
    ctx.restore()
  }

  ctx.fillStyle = 'rgba(8, 16, 17, 0.5)'
  ctx.fillRect(0, 0, width, height)

  const gradient = ctx.createLinearGradient(0, 0, 0, height)
  gradient.addColorStop(0, 'rgba(8, 16, 17, 0.4)')
  gradient.addColorStop(0.45, 'rgba(8, 16, 17, 0.16)')
  gradient.addColorStop(1, 'rgba(8, 16, 17, 0.6)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)
}

const layoutStats = (report) => {
  const stats = [
    { label: '学习时长', value: `${formatNumber(report.totalHours)} 小时` },
    { label: '完成番茄', value: `${formatNumber(report.totalPomodoros)} 个` },
    { label: '学习天数', value: `${formatNumber(report.activeDays)} 天` },
  ]
  if (report.longestStreak.days > 1) {
    stats.push({ label: '最长连续', value: `${report.longestStreak.days} 天` })
  }
  return stats
}

const drawReport = (ctx, report, sticker) => {
  const contentWidth = WIDTH - PADDING * 2
  const stats = layoutStats(report)
  const hasChat = report.chat.messages > 0
  let y = PADDING

  ctx.fillStyle = ACCENT
  ctx.fillRect(PADDING, y, 56, 6)
  y += 96

  drawText(ctx, '这一年，和 Miku 一起', PADDING, y, { weight: 800, size: 76, spacing: '-2px', family: TITLE_FONT })
  y += 66

  drawText(ctx, `${formatDate(report.range.start)} — ${formatDate(report.range.end)}`, PADDING, y, {
    size: 27,
    weight: 500,
    color: ACCENT,
    spacing: '1px',
  })
  y += 50

  if (report.nickname) {
    drawText(ctx, report.nickname, PADDING, y, { weight: 400, size: 30, color: MUTED })
    y += 46
  }

  ctx.strokeStyle = DIVIDER
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(PADDING, y)
  ctx.lineTo(WIDTH - PADDING, y)
  ctx.stroke()
  y += 70

  const cellWidth = contentWidth / 2
  stats.forEach((stat, index) => {
    const x = PADDING + (index % 2) * cellWidth
    const rowY = y + Math.floor(index / 2) * 126
    drawText(ctx, stat.label, x, rowY, { size: 24, color: MUTED, spacing: '1px' })
    drawText(ctx, stat.value, x, rowY + 56, { weight: 700, size: 52, spacing: '-1px' })
  })
  y += Math.ceil(stats.length / 2) * 126 + 18

  const lifetimeHours = Number(report.lifetime?.totalHours) || 0
  if (lifetimeHours > report.totalHours) {
    drawText(ctx, `累计至今 ${formatNumber(lifetimeHours)} 小时`, PADDING, y, { size: 24, color: FAINT })
    y += 64
  }

  drawText(ctx, '学习热力图', PADDING, y, { weight: 700, size: 30 })
  y += 52

  const cell = 15
  const step = 17
  const gridLeft = PADDING + 30
  const startDate = parseDateKey(report.range.start)
  const totalDays = dayDiff(report.range.end, report.range.start) + 1
  const lead = startDate.getDay()

  for (const row of [1, 3, 5]) {
    drawText(ctx, ['日', '一', '二', '三', '四', '五', '六'][row], gridLeft - 8, y + row * step + 12, {
      size: 14,
      color: MUTED,
      align: 'right',
    })
  }

  let lastLabelColumn = -3
  for (let i = 0; i < totalDays; i++) {
    const date = new Date(startDate)
    date.setDate(startDate.getDate() + i)
    if (date.getDate() !== 1 && i !== 0) continue
    const column = Math.floor((lead + i) / 7)
    if (column - lastLabelColumn < 3) continue
    drawText(ctx, `${date.getMonth() + 1}月`, gridLeft + column * step, y - 14, { size: 15, color: MUTED })
    lastLabelColumn = column
  }

  for (let i = 0; i < totalDays; i++) {
    const date = new Date(startDate)
    date.setDate(startDate.getDate() + i)
    const slot = lead + i
    ctx.fillStyle = HEAT_COLORS[heatLevel((report.days || {})[toDateKey(date)] || 0)]
    ctx.beginPath()
    ctx.roundRect(gridLeft + Math.floor(slot / 7) * step, y + (slot % 7) * step, cell, cell, 3)
    ctx.fill()
  }

  const legendTop = y + 7 * step + 14
  const legendLeft = WIDTH - PADDING - 5 * (cell + 4)
  drawText(ctx, '少', legendLeft - 20, legendTop + 12, { size: 13, color: FAINT })
  HEAT_COLORS.forEach((color, level) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(legendLeft + level * (cell + 4), legendTop, cell, cell, 3)
    ctx.fill()
  })
  drawText(ctx, '多', legendLeft + 5 * (cell + 4) + 2, legendTop + 12, { size: 13, color: FAINT })
  y = legendTop + cell + 34

  if (report.busiestDay.date) {
    drawText(ctx, '最投入的一天', PADDING, y, { size: 24, color: MUTED, spacing: '1px' })
    drawText(
      ctx,
      `${report.busiestDay.date.replace(/-/g, '.')}　${formatNumber(report.busiestDay.seconds / 3600)} 小时`,
      PADDING,
      y + 54,
      { weight: 700, size: 40 }
    )
    y += 132
  }

  if (hasChat) {
    const lines = [`在聊天室说了 ${formatNumber(report.chat.messages)} 句话`]
    if (report.chat.daysTogether > 0) lines.push(`有 ${report.chat.daysTogether} 天在这里聊过`)
    drawText(ctx, '聊天室', PADDING, y, { size: 24, color: MUTED, spacing: '1px' })

    const textTop = y + 54
    lines.forEach((line, index) => {
      drawText(ctx, line, PADDING, textTop + index * 48, { weight: 500, size: 32 })
    })

    if (sticker) {
      const size = 108
      const stickerX = WIDTH - PADDING - size
      const stickerY = y - 10
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(stickerX, stickerY, size, size, 16)
      ctx.clip()
      ctx.drawImage(sticker, stickerX, stickerY, size, size)
      ctx.restore()
      drawText(ctx, '最常用', stickerX + size / 2, stickerY + size + 28, {
        size: 20,
        color: FAINT,
        align: 'center',
      })
    }
    y = textTop + lines.length * 48 + 20
  }

  ctx.strokeStyle = DIVIDER
  ctx.beginPath()
  ctx.moveTo(PADDING, y)
  ctx.lineTo(WIDTH - PADDING, y)
  ctx.stroke()
  y += 58

  if (report.site.hoursPercentile !== null) {
    const lines = wrapText(
      ctx,
      `全站 ${formatNumber(report.site.learners)} 位用户里，你的学习时长超过了其中 ${report.site.hoursPercentile}%`,
      contentWidth,
      32,
      600
    )
    lines.forEach((line, index) => {
      drawText(ctx, line, PADDING, y + index * 48, { weight: 600, size: 32 })
    })
    y += lines.length * 48 + 14
  }

  drawText(
    ctx,
    `这一年，大家一共在这里学习了 ${formatNumber(report.site.totalHours)} 小时`,
    PADDING,
    y,
    { size: 27, color: MUTED }
  )
  y += 50

  drawText(ctx, `study.mikumod.com　第 ${report.siteDays} 天`, PADDING, y, { size: 23, color: FAINT })

  return y + PADDING
}

export const renderReportImage = async (report, { stickerUrl } = {}) => {
  const backgroundUrl = BACKGROUNDS[Math.floor(Math.random() * BACKGROUNDS.length)] || ''
  const [sticker, background] = await Promise.all([
    loadImage(stickerUrl),
    loadImage(backgroundUrl),
  ])

  const scratch = document.createElement('canvas')
  scratch.width = WIDTH
  scratch.height = 3000
  const usedHeight = drawReport(scratch.getContext('2d'), report, sticker)

  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = Math.max(1200, Math.ceil(usedHeight))
  const ctx = canvas.getContext('2d')
  drawBackground(ctx, background, canvas.width, canvas.height)
  drawReport(ctx, report, sticker)

  return canvas
}

export const downloadCanvas = (canvas, filename) => {
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, 'image/png')
}
