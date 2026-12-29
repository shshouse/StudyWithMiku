import test from 'node:test'
import assert from 'node:assert/strict'
import { ref, reactive } from 'vue'
import { createStudyWorkspace } from './useStudyWorkspace.js'
import { getDefaultPomodoroSettings } from '../utils/userSettings.js'

const clone = value => JSON.parse(JSON.stringify(value))

function setup({ loggedIn = true, uid = 'A', owner = '', fetchFails = false, tokenChanged = false, prevTokenUser = '' } = {}) {
  const values = new Map()
  if (owner) values.set('study_data_owner_id', owner)
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  }
  const auth = {
    token: ref(loggedIn ? `tok-${uid}` : ''),
    userId: ref(loggedIn ? uid : ''),
    isLoggedIn: ref(loggedIn),
    tokenUserChanged: ref(tokenChanged),
    previousTokenUserId: ref(prevTokenUser),
    isTokenExpired: () => false,
    clearTokenUserChanged() {
      auth.tokenUserChanged.value = false
      auth.previousTokenUserId.value = ''
    },
    logout: async () => {
      auth.token.value = ''
      auth.userId.value = ''
      auth.isLoggedIn.value = false
      auth.tokenUserChanged.value = false
      auth.previousTokenUserId.value = ''
      return true
    },
  }
  const calls = { resetBaseline: 0, pushAll: 0, syncLogins: [], paused: 0, toasts: 0 }
  const state = reactive({
    stats: { totalStudyTime: 0, totalPomodoros: 0, todayStudyTime: 0, todayPomodoros: 0, lastDate: '2026-11-08' },
    todos: [],
    settings: { ...getDefaultPomodoroSettings(), countdowns: [] },
    calendar: { dailyLog: {}, plans: {} },
  })
  const failOr = value => fetchFails ? Promise.reject(new Error('offline')) : Promise.resolve(value)
  const sync = {
    resetBaseline: () => { calls.resetBaseline++ },
    syncOnLogin: (stats, todos, settings) => {
      calls.syncLogins.push(clone({ stats, todos, settings }))
      return failOr({ autoMerged: false, applyRemote: clone({ stats, todos, settings }) })
    },
    syncCalendar: localCal => failOr(clone(localCal)),
    pushAll: () => { calls.pushAll++; return Promise.resolve(true) },
  }
  const workspace = createStudyWorkspace({
    auth,
    sync,
    storage,
    getTokenUserId: () => auth.userId.value,
    getSnapshot: () => ({
      stats: { ...state.stats },
      todos: state.todos,
      settings: state.settings,
      calendar: state.calendar,
    }),
    applyData: data => {
      if (data.stats) Object.assign(state.stats, data.stats)
      if (data.todos) state.todos = clone(data.todos)
      if (data.settings) state.settings = clone(data.settings)
    },
    applyCalendar: cal => {
      state.calendar = clone(cal || { dailyLog: {}, plans: {} })
    },
    clearWorkspaceState: () => {
      state.stats = { totalStudyTime: 0, totalPomodoros: 0, todayStudyTime: 0, todayPomodoros: 0, lastDate: '2026-11-08' }
      state.todos = []
      state.settings = { ...getDefaultPomodoroSettings(), countdowns: [] }
      state.calendar = { dailyLog: {}, plans: {} }
    },
    pauseActiveTimer: () => { calls.paused++ },
    onAutoMerged: () => { calls.toasts++ },
  })
  return { workspace, auth, state, storage, values, calls }
}

test('continuous stopwatch ticks cannot starve autosave; manual sync consumes the pending save', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const { workspace, calls } = setup({ owner: 'A' })
  t.after(workspace.dispose)
  for (let i = 0; i < 60; i++) {
    workspace.triggerSync()
    t.mock.timers.tick(1000)
  }
  assert.equal(calls.pushAll, 2)
  workspace.triggerSync()
  await workspace.manualSync()
  t.mock.timers.tick(3000)
  assert.equal(calls.pushAll, 3)
  workspace.triggerSync()
  t.mock.timers.tick(2000)
  assert.equal(calls.pushAll, 4)
})

test('logout preserves on-screen data and timer while switching to another account stashes A safely even under quota errors', async () => {
  const ctx = setup({ loggedIn: true, uid: 'A', owner: 'A' })
  try {
    ctx.state.stats.totalStudyTime = 240
    ctx.state.stats.todayStudyTime = 240
    ctx.state.todos = [{ id: 'q1', text: 'A private todo', completed: false, pinned: false }]
    ctx.values.set('study_stats', JSON.stringify(ctx.state.stats))

    await ctx.workspace.handleLogout()
    assert.equal(ctx.calls.paused, 0)
    assert.equal(ctx.state.stats.totalStudyTime, 240)
    assert.equal(ctx.state.todos[0].id, 'q1')
    assert.equal(ctx.values.get('study_data_owner_id'), 'A')

    const origSetItem = ctx.storage.setItem
    ctx.storage.setItem = () => { throw new Error('QuotaExceededError') }
    ctx.auth.token.value = 'tok-B'
    ctx.auth.isLoggedIn.value = true
    ctx.auth.userId.value = 'B'
    await ctx.workspace.loadAccountData()
    assert.equal(ctx.calls.paused, 1)
    assert.equal(ctx.state.stats.totalStudyTime, 0)
    assert.deepEqual(ctx.state.todos, [])

    ctx.storage.setItem = origSetItem
    await ctx.workspace.handleLogout()
    ctx.calls.syncLogins.length = 0
    ctx.auth.token.value = 'tok-A'
    ctx.auth.isLoggedIn.value = true
    ctx.auth.userId.value = 'A'
    await ctx.workspace.loadAccountData()
    assert.equal(ctx.calls.syncLogins.at(-1).stats.totalStudyTime, 240)
    assert.equal(ctx.calls.syncLogins.at(-1).todos[0].id, 'q1')
  } finally {
    ctx.workspace.dispose()
  }
})

test('offline progress after logout merges into the same account on re-login without clearing screen', async () => {
  const ctx = setup({ loggedIn: true, uid: 'A', owner: 'A' })
  try {
    ctx.state.stats.totalStudyTime = 300
    ctx.state.stats.todayStudyTime = 300
    ctx.state.todos = [{ id: 'a1', text: 'A todo', completed: false, pinned: false }]
    ctx.state.calendar = {
      dailyLog: { '2026-11-08': { studyTime: 300, pomodoros: 1 } },
      plans: { '2026-11-08': [{ id: 'pa', text: 'Plan A' }] },
    }
    await ctx.workspace.handleLogout()
    assert.equal(ctx.state.stats.totalStudyTime, 300)

    ctx.state.stats.totalStudyTime = 360
    ctx.state.stats.todayStudyTime = 360
    ctx.state.todos = [{ id: 'g1', text: 'Offline todo', completed: false, pinned: false }, ...ctx.state.todos]
    ctx.state.calendar.dailyLog['2026-11-08'] = { studyTime: 360, pomodoros: 2 }

    ctx.calls.syncLogins.length = 0
    ctx.auth.token.value = 'tok-A'
    ctx.auth.isLoggedIn.value = true
    ctx.auth.userId.value = 'A'
    await ctx.workspace.loadAccountData()
    assert.equal(ctx.calls.syncLogins.at(-1).stats.totalStudyTime, 360)
    assert.deepEqual(ctx.calls.syncLogins.at(-1).todos.map(t => t.id), ['g1', 'a1'])
    assert.equal(ctx.state.calendar.dailyLog['2026-11-08'].studyTime, 360)
  } finally {
    ctx.workspace.dispose()
  }
})
