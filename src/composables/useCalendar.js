import { ref, computed } from 'vue'
import { isRecord, readStoredJson, writeStoredJson } from '../utils/storage.js'
import { formatLocalDate, isDateKey } from '../utils/date.js'

const CALENDAR_KEY = 'study_calendar'
const DAILY_LOG_KEY = 'study_daily_log'
const nonnegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0

export function sanitizeDailyLog(value) {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .filter(([date, log]) => isDateKey(date) && isRecord(log))
    .map(([date, log]) => [date, {
      studyTime: nonnegative(log.studyTime) ? log.studyTime : 0,
      pomodoros: nonnegative(log.pomodoros) ? log.pomodoros : 0,
    }]))
}

export function sanitizePlans(value) {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .filter(([date, plans]) => isDateKey(date) && Array.isArray(plans))
    .map(([date, plans]) => [date, plans.filter(plan => isRecord(plan) &&
      (typeof plan.id === 'string' || typeof plan.id === 'number') && typeof plan.text === 'string')]))
}

const formatDate = (date) => formatLocalDate(date)

const getToday = () => formatDate(new Date())

// 每日学习记录 { '2026-03-27': { studyTime: 3600, pomodoros: 4 } }
const loadDailyLog = () => sanitizeDailyLog(readStoredJson(DAILY_LOG_KEY, {}))

const saveDailyLog = (log) => writeStoredJson(DAILY_LOG_KEY, log)

// 学习计划 { '2026-03-27': [{ id, text, done, color }] }
const loadPlans = () => sanitizePlans(readStoredJson(CALENDAR_KEY, {}))

const savePlans = (plans) => writeStoredJson(CALENDAR_KEY, plans)

const dailyLog = ref(loadDailyLog())
const plans = ref(loadPlans())

export function useCalendar() {
  const currentMonth = ref(new Date())

  const year = computed(() => currentMonth.value.getFullYear())
  const month = computed(() => currentMonth.value.getMonth())

  const prevMonth = () => {
    const d = new Date(currentMonth.value)
    d.setDate(1)
    d.setMonth(d.getMonth() - 1)
    currentMonth.value = d
  }

  const nextMonth = () => {
    const d = new Date(currentMonth.value)
    d.setDate(1)
    d.setMonth(d.getMonth() + 1)
    currentMonth.value = d
  }

  const goToday = () => {
    currentMonth.value = new Date()
  }

  // 生成日历网格（包含上月尾/下月头的填充日）
  const calendarDays = computed(() => {
    const y = year.value
    const m = month.value
    const firstDay = new Date(y, m, 1).getDay() // 0=周日
    const daysInMonth = new Date(y, m + 1, 0).getDate()
    const daysInPrevMonth = new Date(y, m, 0).getDate()

    const days = []

    // 上月填充
    for (let i = firstDay - 1; i >= 0; i--) {
      const day = daysInPrevMonth - i
      const date = formatDate(new Date(y, m - 1, day))
      days.push({ day, date, isCurrentMonth: false })
    }

    // 当月
    for (let d = 1; d <= daysInMonth; d++) {
      const date = formatDate(new Date(y, m, d))
      days.push({ day: d, date, isCurrentMonth: true })
    }

    // 下月填充到42格（6行）
    const remaining = 42 - days.length
    for (let d = 1; d <= remaining; d++) {
      const date = formatDate(new Date(y, m + 1, d))
      days.push({ day: d, date, isCurrentMonth: false })
    }

    return days
  })

  const getDayLog = (dateStr) => dailyLog.value[dateStr] || { studyTime: 0, pomodoros: 0 }

  // 热力图等级 0-4，基于当天学习时间
  const getHeatLevel = (dateStr) => {
    const log = getDayLog(dateStr)
    const time = log.studyTime || 0
    if (time === 0) return 0
    if (time < 3600) return 1
    if (time < 7200) return 2
    if (time < 14400) return 3
    return 4
  }

  // 记录当日学习（由外部 addStudyTime/addPomodoro 调用）
  const recordStudyTime = (seconds) => {
    const today = getToday()
    if (!dailyLog.value[today]) {
      dailyLog.value[today] = { studyTime: 0, pomodoros: 0 }
    }
    dailyLog.value[today].studyTime += seconds
    saveDailyLog(dailyLog.value)
  }

  const recordPomodoro = () => {
    const today = getToday()
    if (!dailyLog.value[today]) {
      dailyLog.value[today] = { studyTime: 0, pomodoros: 0 }
    }
    dailyLog.value[today].pomodoros += 1
    saveDailyLog(dailyLog.value)
  }

  // 获取月度统计
  const monthStats = computed(() => {
    const y = year.value
    const m = month.value
    const daysInMonth = new Date(y, m + 1, 0).getDate()
    let totalTime = 0
    let totalPomodoros = 0
    let activeDays = 0

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = formatDate(new Date(y, m, d))
      const log = dailyLog.value[dateStr]
      if (log && log.studyTime > 0) {
        totalTime += log.studyTime
        totalPomodoros += log.pomodoros || 0
        activeDays++
      }
    }

    return { totalTime, totalPomodoros, activeDays }
  })

  const getCalendarData = () => ({
    dailyLog: dailyLog.value,
    plans: plans.value,
  })

  const setCalendarData = (data, { persist = true } = {}) => {
    dailyLog.value = sanitizeDailyLog(data?.dailyLog)
    plans.value = sanitizePlans(data?.plans)
    if (persist) {
      saveDailyLog(dailyLog.value)
      savePlans(plans.value)
    }
  }

  return {
    currentMonth,
    year,
    month,
    calendarDays,
    prevMonth,
    nextMonth,
    goToday,
    getDayLog,
    getHeatLevel,
    recordStudyTime,
    recordPomodoro,
    monthStats,
    formatDate,
    getCalendarData,
    setCalendarData,
    dailyLog,
    plans,
  }
}
