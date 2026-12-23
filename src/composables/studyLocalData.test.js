import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope, watch } from 'vue'
import { useCalendar } from './useCalendar.js'
import { useCountdown, getCountdownDays } from './useCountdown.js'
import { readStoredJson, writeStoredJson, sanitizeDailyLog, sanitizePlans, formatLocalDate, normalizeStudyDate } from '../utils/studyStorage.js'

test('calendar navigation moves exactly one month from month-end and across years', () => {
  const c = useCalendar()
  for (const [year, month, day, direction, expectedYear, expectedMonth] of [
    [2026, 0, 31, 'nextMonth', 2026, 1], [2024, 2, 31, 'prevMonth', 2024, 1],
    [2026, 11, 31, 'nextMonth', 2027, 0], [2026, 0, 31, 'prevMonth', 2025, 11],
  ]) {
    c.currentMonth.value = new Date(year, month, day)
    c[direction]()
    assert.equal(c.year.value, expectedYear)
    assert.equal(c.month.value, expectedMonth)
    assert.equal(c.calendarDays.value.length, 42)
  }
})

test('denied and corrupt storage keep calendar and countdown edits usable', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied') } })
  try {
    assert.deepEqual(readStoredJson('x', {}), {})
    assert.equal(writeStoredJson('x', {}), false)
    const c = useCalendar()
    c.setCalendarData(null)
    c.recordStudyTime(60)
    c.recordPomodoro()
    assert.equal(Object.values(c.dailyLog.value)[0].studyTime, 60)
    const countdown = useCountdown()
    countdown.setCountdowns([])
    assert.equal(countdown.addCountdown('exam', '2027-01-01'), true)
    countdown.deleteCountdown(countdown.countdowns.value[0].id)
    assert.deepEqual(countdown.countdowns.value, [])
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
  assert.deepEqual(readStoredJson('x', [], () => true, { getItem: () => '{' }), [])
  assert.deepEqual(sanitizeDailyLog([]), {})
  assert.deepEqual(sanitizeDailyLog({ '2026-11-08': { studyTime: 'bad', pomodoros: 3 }, bad: 3 }), { '2026-11-08': { studyTime: 0, pomodoros: 3 } })
  assert.deepEqual(sanitizePlans({ '2026-11-08': [null, { id: 1, text: 'read' }], bad: [] }), { '2026-11-08': [{ id: 1, text: 'read' }] })
})

test('countdown IDs stay unique for same-millisecond additions and reactive watch tracks immutable ref updates', async () => {
  assert.equal(useCountdown.length, 0)
  const scope = effectScope()
  let notifications = 0
  scope.run(() => {
    const { countdowns } = useCountdown()
    watch(countdowns, () => { notifications++ }, { flush: 'sync' })
  })
  const editor = useCountdown()
  editor.setCountdowns([])
  notifications = 0
  const beforeRef = editor.countdowns.value
  const now = Date.now
  Date.now = () => 42
  try {
    assert.equal(editor.addCountdown('one', '2027-01-01'), true)
    assert.notEqual(editor.countdowns.value, beforeRef)
    assert.equal(editor.addCountdown('two', '2027-01-01'), true)
  } finally { Date.now = now }
  assert.notEqual(editor.countdowns.value[0].id, editor.countdowns.value[1].id)
  assert.equal(notifications, 2)
  editor.deleteCountdown(editor.countdowns.value[0].id)
  assert.equal(notifications, 3)
  scope.stop()
  editor.addCountdown('after unmount', '2027-01-01')
  assert.equal(notifications, 3)
  editor.setCountdowns([])
  assert.equal(editor.addCountdown('bad', '2027-02-30'), false)
  assert.equal(getCountdownDays('2027-02-30'), null)
})
