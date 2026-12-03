import assert from 'node:assert/strict'
import test from 'node:test'

import { buildYearlyReport, defaultRange, heatLevel } from './reportImage.js'

const RANGE = { start: '2025-12-02', end: '2026-12-01' }

const baseInput = (overrides = {}) => ({
  dailyLog: {},
  plans: {},
  todos: [],
  stats: {},
  chat: {},
  snapshot: {},
  siteInfo: { days: 365 },
  nickname: '米库',
  start: RANGE.start,
  end: RANGE.end,
  ...overrides,
})

const logOfDays = (startDate, days, hoursPerDay) => {
  const log = {}
  for (let i = 0; i < days; i++) {
    const date = new Date(startDate)
    date.setDate(date.getDate() + i)
    log[`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`] = {
      studyTime: hoursPerDay * 3600,
      pomodoros: 1,
    }
  }
  return log
}

test('单日超过 24 小时的记录按 24 小时封顶', () => {
  const report = buildYearlyReport(baseInput({
    dailyLog: { '2026-09-12': { studyTime: 1121400, pomodoros: 415 } },
  }))

  assert.equal(report.totalSeconds, 86400)
  assert.equal(report.busiestDay.seconds, 86400)
})

test('窗口外的记录不计入，窗口两端包含在内', () => {
  const report = buildYearlyReport(baseInput({
    dailyLog: {
      '2025-12-01': { studyTime: 3600, pomodoros: 1 },
      '2025-12-02': { studyTime: 7200, pomodoros: 2 },
      '2026-12-01': { studyTime: 1800, pomodoros: 1 },
      '2026-12-02': { studyTime: 9999, pomodoros: 9 },
    },
  }))

  assert.equal(report.totalSeconds, 9000)
  assert.equal(report.activeDays, 2)
})

test('连续学习天数取最长一段并报告起止日期', () => {
  const report = buildYearlyReport(baseInput({
    dailyLog: {
      '2026-03-01': { studyTime: 60 },
      '2026-03-02': { studyTime: 60 },
      '2026-03-03': { studyTime: 60 },
      '2026-03-09': { studyTime: 60 },
      '2026-03-10': { studyTime: 60 },
    },
  }))

  assert.deepEqual(report.longestStreak, { days: 3, start: '2026-03-01', end: '2026-03-03' })
})

test('跨月的连续记录也能识别', () => {
  const report = buildYearlyReport(baseInput({
    dailyLog: {
      '2026-01-31': { studyTime: 60 },
      '2026-02-01': { studyTime: 60 },
      '2026-02-02': { studyTime: 60 },
    },
  }))

  assert.deepEqual(report.longestStreak, { days: 3, start: '2026-01-31', end: '2026-02-02' })
})

test('零学习时长的日期不计入活跃天数，并中断连续记录', () => {
  const report = buildYearlyReport(baseInput({
    dailyLog: {
      '2026-04-01': { studyTime: 60 },
      '2026-04-02': { studyTime: 0 },
      '2026-04-03': { studyTime: 60 },
    },
  }))

  assert.equal(report.activeDays, 2)
  assert.equal(report.longestStreak.days, 1)
})

test('百分位落在区间内部时向下取整', () => {
  const snapshot = { hoursPercentile: Array.from({ length: 101 }, (_, i) => i * 10) }

  assert.equal(buildYearlyReport(baseInput({ snapshot })).site.hoursPercentile, 0)

  const withHours = buildYearlyReport(baseInput({
    snapshot,
    dailyLog: logOfDays(new Date(2026, 0, 1), 55, 10),
  }))
  assert.equal(withHours.totalHours, 550)
  assert.equal(withHours.site.hoursPercentile, 55)
})

test('超过全站最高记录时百分位为 100', () => {
  const snapshot = { hoursPercentile: Array.from({ length: 101 }, (_, i) => i) }
  const report = buildYearlyReport(baseInput({
    snapshot,
    dailyLog: logOfDays(new Date(2026, 0, 1), 25, 20),
  }))

  assert.equal(report.totalHours, 500)
  assert.equal(report.site.hoursPercentile, 100)
})

test('逐日数据只保留窗口内、已按天封顶的秒数', () => {
  const report = buildYearlyReport(baseInput({
    dailyLog: {
      '2025-12-01': { studyTime: 3600 },
      '2025-12-05': { studyTime: 1121400 },
      '2026-12-01': { studyTime: 1800 },
    },
  }))

  assert.deepEqual(report.days, {
    '2025-12-05': 86400,
    '2026-12-01': 1800,
  })
})

test('热力等级按四档时长切分', () => {
  assert.equal(heatLevel(0), 0)
  assert.equal(heatLevel(59), 1)
  assert.equal(heatLevel(3600), 2)
  assert.equal(heatLevel(7199), 2)
  assert.equal(heatLevel(7200), 3)
  assert.equal(heatLevel(14399), 3)
  assert.equal(heatLevel(14400), 4)
})

test('计划和待办分别统计完成数', () => {
  const report = buildYearlyReport(baseInput({
    plans: {
      '2026-02-01': [{ id: 1, done: true }, { id: 2, done: false }],
      '2024-02-01': [{ id: 3, done: true }],
    },
    todos: [{ completed: true }, { completed: false }],
  }))

  assert.deepEqual(report.plans, { total: 2, done: 1 })
  assert.deepEqual(report.todos, { total: 2, done: 1 })
})

test('缺少聊天与全站数据时不抛错', () => {
  const report = buildYearlyReport(baseInput({ chat: undefined, snapshot: undefined }))

  assert.equal(report.chat.messages, 0)
  assert.equal(report.site.learners, 0)
  assert.equal(report.site.hoursPercentile, null)
})

test('默认窗口是截至今天的 365 天', () => {
  assert.deepEqual(defaultRange(new Date(2026, 11, 1)), { start: '2025-12-02', end: '2026-12-01' })
  assert.deepEqual(defaultRange(new Date(2026, 2, 1)), { start: '2025-03-02', end: '2026-03-01' })
})
