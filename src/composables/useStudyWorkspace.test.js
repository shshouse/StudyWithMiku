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

test('quota failure on A logout followed by B login does not overwrite A in-memory stash with cleared workspace', async () => {
  const ctx = setup({ loggedIn: true, uid: 'A', owner: 'A' })
  try {
    ctx.state.stats.totalStudyTime = 240
    ctx.state.stats.todayStudyTime = 240
    ctx.state.todos = [{ id: 'q1', text: 'A private todo', completed: false, pinned: false }]
    ctx.values.set('study_stats', JSON.stringify(ctx.state.stats))

    const origSetItem = ctx.storage.setItem
    ctx.storage.setItem = () => { throw new Error('QuotaExceededError') }
    await ctx.workspace.handleLogout()
    assert.equal(ctx.state.stats.totalStudyTime, 0)
    assert.deepEqual(ctx.state.todos, [])
    assert.equal(ctx.values.get('study_data_owner_id'), 'A')

    ctx.storage.setItem = origSetItem
    ctx.auth.token.value = 'tok-B'
    ctx.auth.isLoggedIn.value = true
    ctx.auth.userId.value = 'B'
    await ctx.workspace.loadAccountData()
    assert.equal(ctx.values.get('study_data_owner_id'), 'B')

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

test('guest progress accrued while logged out merges cleanly into returning user stash via shared merge rules', async () => {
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

    ctx.state.stats.totalStudyTime = 60
    ctx.state.stats.todayStudyTime = 60
    ctx.state.todos = [{ id: 'g1', text: 'Guest todo', completed: false, pinned: false }]
    ctx.state.calendar = {
      dailyLog: { '2026-11-08': { studyTime: 60, pomodoros: 1 } },
      plans: { '2026-11-08': [{ id: 'pg', text: 'Plan Guest' }] },
    }

    ctx.calls.syncLogins.length = 0
    ctx.auth.token.value = 'tok-A'
    ctx.auth.isLoggedIn.value = true
    ctx.auth.userId.value = 'A'
    await ctx.workspace.loadAccountData()
    assert.equal(ctx.calls.syncLogins.at(-1).stats.totalStudyTime, 360)
    assert.equal(ctx.calls.syncLogins.at(-1).stats.todayStudyTime, 360)
    assert.deepEqual(ctx.calls.syncLogins.at(-1).todos.map(t => t.id), ['g1', 'a1'])
    assert.equal(ctx.state.calendar.dailyLog['2026-11-08'].studyTime, 360)
    assert.deepEqual(ctx.state.calendar.plans['2026-11-08'].map(p => p.id), ['pg', 'pa'])
  } finally {
    ctx.workspace.dispose()
  }
})
