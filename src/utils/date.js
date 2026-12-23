const pad2 = value => String(value).padStart(2, '0')

export const formatLocalDate = (date = new Date()) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`

export const isDateKey = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

// 存量统计记录中的日期可能是 Date.prototype.toDateString 文本。
export const normalizeStudyDate = value => {
  if (typeof value !== 'string' || !value) return ''
  if (isDateKey(value)) return value
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? '' : formatLocalDate(parsed)
}
