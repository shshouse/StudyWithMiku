import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as vue from 'vue'
import * as settings from '../utils/userSettings.js'
import * as storageUtils from '../utils/storage.js'
import * as dateUtils from '../utils/date.js'
import * as studyWorkspace from '../composables/useStudyWorkspace.js'
import * as musicShare from '../data/musicShare.js'
import * as chatReply from '../composables/useChatReply.js'

const filename = new URL('./PomodoroTimer.vue', import.meta.url)
const { descriptor } = parse(await readFile(filename, 'utf8'))
const compiled = compileScript(descriptor, { id: 'timer-regression' }).content

function fixture({ loggedIn = false, owner = '', fetchFails = false, tokenChanged = false, prevTokenUser = '' } = {}) {
  chatReply.clearChatReplyTarget()
  const savedGlobals = Object.fromEntries(
    ['localStorage', 'document', 'window', 'Audio'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  )
  const values = new Map()
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  }
  if (owner) values.set('study_data_owner_id', owner)
  globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
  globalThis.window = {}
  const mounted = []
  const authLoggedIn = vue.ref(loggedIn)
  const authUserId = vue.ref(loggedIn ? 'B' : '')
  const authToken = vue.ref(loggedIn ? 'token' : '')
  const authTokenChanged = vue.ref(tokenChanged)
  const authPrevUser = vue.ref(prevTokenUser)
  const calls = { sync: 0, sound: 0, musicIn: 0, musicOut: 0, resetBaseline: 0, syncLogins: [], chat: [], chatSucceeds: true }
  globalThis.Audio = class {
    play() { calls.sound++; return Promise.resolve() }
    pause() {}
  }
  const countdowns = vue.ref([{ id: 'old', title: 'Private A', date: '2030-01-01' }])
  let calendar = { dailyLog: { '2026-01-01': { studyTime: 120 } }, plans: {} }
  const player = { audio: { paused: false } }
  const failOr = value => fetchFails ? Promise.reject(new Error('offline')) : Promise.resolve(value)
  const modules = {
    vue: { ...vue, onMounted: fn => mounted.push(fn), onUnmounted() {} },
    '../utils/userSettings.js': settings,
    '../utils/storage.js': storageUtils,
    '../utils/date.js': dateUtils,
    '../composables/useStudyWorkspace.js': studyWorkspace,
    '../data/musicShare.js': musicShare,
    '../composables/useChatReply.js': chatReply,
    '../composables/useStudyAuth.js': {
      useStudyAuth: () => ({
        token: authToken,
        username: vue.ref('B'),
        userId: authUserId,
        tokenUserChanged: authTokenChanged,
        previousTokenUserId: authPrevUser,
        sessionExpired: vue.ref(false),
        isLoggedIn: authLoggedIn,
        isTokenExpired: () => false,
        clearTokenUserChanged() { authTokenChanged.value = false; authPrevUser.value = '' },
        logout: async () => { authToken.value = ''; authUserId.value = ''; authLoggedIn.value = false; authTokenChanged.value = false; authPrevUser.value = ''; return true },
      }),
      getTokenUserId: () => authUserId.value,
    },
    '../composables/useOnlineCount.js': { useOnlineCount: () => ({ messages: vue.ref([]), sendChatMessage: (content, location) => { calls.chat.push({ content, location }); return calls.chatSucceeds } }) },
    '../composables/useGeoLocation.js': { useGeoLocation: () => ({ location: vue.ref(''), detect() {} }) },
    '../composables/useUserProfiles.js': { useUserProfiles: () => ({ profiles: {}, ensureProfiles() {} }) },
    '../composables/useMusic.js': { useMusic: () => ({ playlistId: vue.ref('1'), platform: vue.ref('netease'), bitrate: vue.ref('320'), customPlaylists: vue.ref([]), songs: vue.ref([]), isImportPlatform: () => false }) },
    '../utils/playlistId.js': { extractPlaylistId: value => ({ id: value, platform: '' }) },
    '../utils/aplayerReset.js': { replaceAPlayerSongs() {} },
    '../composables/useStudySync.js': {
      useStudySync: () => ({
        syncStatus: vue.ref('idle'),
        lastSyncTime: vue.ref(null),
        resetBaseline: () => { calls.resetBaseline++ },
        fetchRemoteData: () => failOr(null),
        fetchCalendar: () => failOr({ dailyLog: {}, plans: {} }),
        syncOnLogin: (s, t, cfg) => {
          calls.syncLogins.push(JSON.parse(JSON.stringify({ stats: s, todos: t, settings: cfg })))
          return failOr({})
        },
        syncCalendar: async localCal => failOr(localCal || calendar),
        pushAll: () => { calls.sync++; return Promise.resolve(true) },
      }),
    },
    '../composables/useCountdown.js': { useCountdown: () => ({ countdowns, setCountdowns: data => { countdowns.value = data } }) },
    '../composables/useCalendar.js': { useCalendar: () => ({ getCalendarData: () => calendar, setCalendarData: data => { calendar = data }, recordStudyTime() {}, recordPomodoro() {} }) },
    '../composables/useCrossfade.js': { useCrossfade: () => ({ crossfadeEnabled: vue.ref(true), fadeMusicIn() { calls.musicIn++ }, fadeMusicOut() { calls.musicOut++ }, duckMusicForNotification() {} }) },
    '../utils/eventBus.js': { getAPlayerInstance: () => player },
    '../data/playlists.js': { recommendPlaylists: [] },
    '../data/quotes.js': { getRandomQuote: () => ({ text: 'test' }), getRandomHitokotoFromApi: async () => null },
  }
  const bindings = {}
  const code = compiled.replace(/^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_, clause, path) => {
    const mod = modules[path] || {}
    if (clause.trim().startsWith('{')) {
      for (const item of clause.replace(/[{}]/g, '').split(',')) {
        const [key, alias] = item.trim().split(/\s+as\s+/)
        bindings[alias || key] = mod[key]
      }
    } else bindings[clause.trim()] = {}
    return ''
  }).replace('export default', 'return').replaceAll('import.meta.env', '({})')
  const component = new Function(...Object.keys(bindings), code)(...Object.values(bindings))
  const scope = vue.effectScope()
  const state = scope.run(() => component.setup({}, { expose() {} }))
  const origStop = scope.stop.bind(scope)
  scope.stop = () => {
    origStop()
    chatReply.clearChatReplyTarget()
    for (const [name, desc] of Object.entries(savedGlobals)) {
      if (desc) Object.defineProperty(globalThis, name, desc)
      else delete globalThis[name]
    }
  }
  return { state, values, calls, mounted, scope, countdowns, authLoggedIn, authUserId, authToken, getCalendar: () => calendar }
}

test('idle-hide switch and restored timer mode persist locally while notificationVolume stays device-local', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture({ loggedIn: true, owner: 'B' })
  try {
    f.state.hidePomodoroOnIdle.value = true
    await vue.nextTick()
    assert.equal(settings.getPomodoroSettings().hidePomodoroOnIdle, true)
    f.state.notificationVolume.value = 0.8
    await vue.nextTick()
    t.mock.timers.tick(3000)
    assert.equal(settings.getPomodoroSettings().notificationVolume, 0.8)
    assert.equal(f.calls.sync, 1)

    f.state.applyRemoteData({ settings: { timerMode: 'stopwatch', notificationVolume: 0.2 } })
    await vue.nextTick()
    assert.equal(f.state.timerMode.value, 'stopwatch')
    assert.equal(f.state.notificationVolume.value, 0.8)
    assert.equal(settings.getPomodoroSettings().timerMode, 'stopwatch')
    assert.equal(settings.getPomodoroSettings().notificationVolume, 0.8)
    assert.deepEqual(f.countdowns.value, [])

    f.state.notificationVolume.value = 0.4
    await vue.nextTick()
    t.mock.timers.tick(3000)
    assert.equal(f.calls.sync, 1)
    assert.equal(Object.hasOwn(f.state.withCountdownsSettings(), 'notificationVolume'), false)
  } finally { f.scope.stop() }
})

test('full local storage cannot stop timer tick scheduling', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture()
  const warn = console.warn
  try {
    console.warn = () => {}
    f.state.timerMode.value = 'stopwatch'
    f.state.startTimer()
    localStorage.setItem = () => { throw new Error('QuotaExceededError') }
    t.mock.timers.tick(1000)
    assert.equal(f.state.stopwatchElapsed.value, 1)
    t.mock.timers.tick(1000)
    assert.equal(f.state.stopwatchElapsed.value, 2)
    assert.equal(f.state.studyStats.todayStudyTime, 2)
  } finally { console.warn = warn; f.scope.stop() }
})

test('returning after multiple phases reconciles net focus/break music state without replaying intermediate transitions or sounds', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture()
  try {
    f.state.focusDuration.value = 0.1
    f.state.breakDuration.value = 0.1
    f.state.timeLeft.value = 6
    f.state.startTimer()
    const sounds = f.calls.sound
    document.visibilityState = 'hidden'
    f.state.handleVisibilityChange()
    t.mock.timers.setTime(Date.now() + 24000)
    document.visibilityState = 'visible'
    f.state.handleVisibilityChange()
    assert.equal(f.calls.musicIn, 0)
    assert.equal(f.calls.musicOut, 0)
    assert.equal(f.calls.sound, sounds)
    assert.equal(f.state.currentStatus.value, 'focus')

    document.visibilityState = 'hidden'
    f.state.handleVisibilityChange()
    t.mock.timers.setTime(Date.now() + 6000)
    document.visibilityState = 'visible'
    f.state.handleVisibilityChange()
    assert.equal(f.calls.musicOut, 1)
    assert.equal(f.calls.musicIn, 0)
    assert.equal(f.calls.sound, sounds)
    assert.notEqual(f.state.currentStatus.value, 'focus')

    document.visibilityState = 'hidden'
    f.state.handleVisibilityChange()
    t.mock.timers.setTime(Date.now() + 6000)
    document.visibilityState = 'visible'
    f.state.handleVisibilityChange()
    assert.equal(f.calls.musicOut, 1)
    assert.equal(f.calls.musicIn, 1)
    assert.equal(f.calls.sound, sounds)
    assert.equal(f.state.currentStatus.value, 'focus')
    assert.ok(f.state.completedPomodoros.value > 0)
  } finally { f.scope.stop() }
})

test('a delayed visible completion still notifies', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture()
  try {
    f.state.startTimer()
    const sounds = f.calls.sound
    f.state.notifyPhaseComplete('focus', Date.now() - 2000)
    t.mock.timers.tick(200)
    assert.equal(f.calls.sound, sounds + 1)
  } finally { f.scope.stop() }
})

test('account mismatch clears private data before a failing fetch, does not tag new owner prematurely, and stashes previous owner data', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture({ loggedIn: true, owner: 'A', fetchFails: true })
  const error = console.error
  try {
    console.error = () => {}
    f.state.studyStats.totalStudyTime = 123
    f.state.todos.value = [{ id: 'a', text: 'Private A' }]
    await f.mounted[1]()
    assert.equal(f.state.studyStats.totalStudyTime, 0)
    assert.deepEqual(f.state.todos.value, [])
    assert.deepEqual(f.countdowns.value, [])
    assert.deepEqual(f.getCalendar(), { dailyLog: {}, plans: {} })
    assert.equal(f.values.get('study_data_owner_id') ?? null, null)
    const stashA = JSON.parse(f.values.get('study_user_stash_v1:A'))
    assert.equal(stashA.stats.totalStudyTime, 123)
    assert.deepEqual(stashA.todos, [{ id: 'a', text: 'Private A' }])
    f.state.triggerSync()
    t.mock.timers.tick(3000)
    assert.equal(f.calls.sync, 0)
  } finally { console.error = error; f.scope.stop() }
})

test('date-only lastDate is preserved on loadStats even when Date(YYYY-MM-DD) shifts to previous local day', () => {
  const RealDate = globalThis.Date
  const todayStr = '2026-11-08'
  class UtcWestDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(2026, 10, 8, 12, 0, 0)
        return
      }
      if (args.length === 1 && args[0] === todayStr) {
        super(2026, 10, 7, 19, 0, 0)
        return
      }
      super(...args)
    }
  }
  globalThis.Date = UtcWestDate
  let f
  try {
    f = fixture()
    f.values.set('study_stats', JSON.stringify({
      totalStudyTime: 90,
      totalPomodoros: 2,
      todayStudyTime: 90,
      todayPomodoros: 2,
      lastDate: todayStr,
    }))
    const loaded = f.state.loadStats()
    assert.equal(loaded.lastDate, todayStr)
    assert.equal(loaded.todayStudyTime, 90)
    assert.equal(loaded.todayPomodoros, 2)
  } finally {
    globalThis.Date = RealDate
    f?.scope.stop()
  }
})

test('manual sync retries account loading after a transient network failure', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture({ loggedIn: true, fetchFails: true })
  const error = console.error
  try {
    console.error = () => {}
    await f.state.loadAccountData()
    assert.equal(f.state.accountDataReady.value, false)
    let attempted = false
    console.error = () => { attempted = true }
    await f.state.manualSync()
    assert.equal(attempted, true)
    assert.equal(f.state.accountDataReady.value, false)
    assert.equal(f.calls.sync, 0)
  } finally { console.error = error; f.scope.stop() }
})

test('crossing midnight resets today while keeping total study time', t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const f = fixture()
  try {
    f.state.studyStats.lastDate = '2000-01-01'
    f.state.studyStats.todayStudyTime = 60
    f.state.studyStats.totalStudyTime = 120
    f.state.addStudyTime(30)
    assert.equal(f.state.studyStats.todayStudyTime, 30)
    assert.equal(f.state.studyStats.totalStudyTime, 150)
    assert.equal(f.state.studyStats.lastDate, f.state.getToday())
  } finally { f.scope.stop() }
})

test('logout keeps screen data intact, switching to another account isolates and stashes previous user, and re-login restores stash', async () => {
  const f = fixture({ loggedIn: true, owner: 'A' })
  try {
    f.authUserId.value = 'A'
    f.state.studyStats.totalStudyTime = 300
    f.state.todos.value = [{ id: 'todo-a', text: 'Offline A', completed: false, pinned: false }]
    await f.state.handleLogout()
    assert.equal(f.state.studyStats.totalStudyTime, 300)
    assert.equal(f.state.todos.value[0].id, 'todo-a')
    assert.equal(f.values.get('study_data_owner_id'), 'A')

    const flushAsync = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve()
    }
    f.calls.resetBaseline = 0
    f.authToken.value = 'token-b'
    f.authLoggedIn.value = true
    f.authUserId.value = 'B'
    await flushAsync()
    assert.equal(f.calls.resetBaseline, 1)
    assert.equal(f.values.get('study_data_owner_id'), 'B')
    assert.equal(f.state.studyStats.totalStudyTime, 0)
    assert.deepEqual(f.state.todos.value, [])

    await f.state.handleLogout()
    f.calls.syncLogins.length = 0
    f.calls.resetBaseline = 0
    f.authToken.value = 'token-a'
    f.authLoggedIn.value = true
    f.authUserId.value = 'A'
    await flushAsync()
    assert.equal(f.calls.resetBaseline, 0)
    assert.equal(f.calls.syncLogins.at(-1).stats.totalStudyTime, 300)
    assert.equal(f.calls.syncLogins.at(-1).todos[0].id, 'todo-a')
    assert.equal(f.values.get('study_user_stash_v1:A') ?? null, null)
  } finally { f.scope.stop() }
})

test('triggerSync called while loadAccountData is in flight flushes once account becomes ready', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture({ loggedIn: true, owner: 'B' })
  try {
    f.state.accountDataReady.value = false
    f.state.triggerSync()
    t.mock.timers.tick(3000)
    assert.equal(f.calls.sync, 0)
    await f.state.loadAccountData()
    assert.equal(f.state.accountDataReady.value, true)
    t.mock.timers.tick(2500)
    assert.equal(f.calls.sync, 1)
  } finally { f.scope.stop() }
})

test('quota failure during account switch preserves disk data and recovers A from in-memory stash on re-login', async () => {
  const f = fixture({ loggedIn: true, owner: 'A' })
  try {
    f.authUserId.value = 'A'
    f.values.set('study_stats', JSON.stringify({ totalStudyTime: 240, totalPomodoros: 3, todayStudyTime: 240, todayPomodoros: 3, lastDate: f.state.getToday() }))
    f.state.studyStats.totalStudyTime = 240
    f.state.todos.value = [{ id: 'q1', text: 'Quota A', completed: false, pinned: false }]
    await f.state.handleLogout()

    const origSetItem = localStorage.setItem
    localStorage.setItem = () => { throw new Error('QuotaExceededError') }
    f.authToken.value = 'token-b'
    f.authLoggedIn.value = true
    f.authUserId.value = 'B'
    for (let i = 0; i < 6; i++) await Promise.resolve()
    assert.equal(f.state.studyStats.totalStudyTime, 0)
    assert.deepEqual(f.state.todos.value, [])
    assert.equal(f.values.get('study_data_owner_id'), 'A')
    assert.equal(JSON.parse(f.values.get('study_stats')).totalStudyTime, 240)

    localStorage.setItem = origSetItem
    await f.state.handleLogout()
    f.calls.syncLogins.length = 0
    f.authToken.value = 'token-a'
    f.authLoggedIn.value = true
    f.authUserId.value = 'A'
    for (let i = 0; i < 6; i++) await Promise.resolve()
    assert.equal(f.calls.syncLogins.at(-1).stats.totalStudyTime, 240)
    assert.equal(f.calls.syncLogins.at(-1).todos[0].id, 'q1')
  } finally { f.scope.stop() }
})

test('tokenUserChanged without local owner tag stashes under previousTokenUserId and owner-tag quota failure keeps stash intact', async () => {
  const f = fixture({ loggedIn: true, owner: '', tokenChanged: true, prevTokenUser: 'A', fetchFails: true })
  const origError = console.error
  try {
    console.error = () => {}
    f.state.studyStats.totalStudyTime = 180
    f.state.todos.value = [{ id: 'legacy-a', text: 'Legacy A' }]
    await f.state.loadAccountData()
    const stashed = JSON.parse(f.values.get('study_user_stash_v1:A'))
    assert.equal(stashed.stats.totalStudyTime, 180)
    assert.equal(stashed.todos[0].id, 'legacy-a')

    const origSetItem = localStorage.setItem
    localStorage.setItem = (key, value) => {
      if (key === 'study_data_owner_id') throw new Error('QuotaExceededError')
      origSetItem(key, value)
    }
    f.authUserId.value = 'A'
    for (let i = 0; i < 6; i++) await Promise.resolve()
    assert.notEqual(f.values.get('study_user_stash_v1:A') ?? null, null)
    localStorage.setItem = origSetItem
  } finally { console.error = origError; f.scope.stop() }
})

test('concurrent loadAccountData for the same user deduplicates and failed offline guest login does not stash guest data on logout', async () => {
  const f = fixture({ loggedIn: true, owner: '' })
  try {
    const [p1, p2] = [f.state.loadAccountData(), f.state.loadAccountData()]
    await Promise.all([p1, p2])
    assert.equal(f.calls.syncLogins.length, 1)
    assert.equal(f.calls.resetBaseline, 1)
  } finally { f.scope.stop() }

  const guest = fixture({ loggedIn: true, owner: '', fetchFails: true })
  const origError = console.error
  try {
    console.error = () => {}
    guest.state.studyStats.totalStudyTime = 150
    await guest.state.loadAccountData()
    assert.equal(guest.state.accountDataReady.value, false)
    await guest.state.handleLogout()
    assert.equal(guest.values.get('study_user_stash_v1:B') ?? null, null)
    assert.equal(guest.state.studyStats.totalStudyTime, 150)
  } finally { console.error = origError; guest.scope.stop() }
})

test('sharing a countdown while replying carries the quote and clears it only after a successful send', async t => {
  const f = fixture()
  try {
    const countdown = { title: '考试', date: '2099-01-01' }
    const payload = musicShare.buildCountdownShareMessage(countdown)
    chatReply.setChatReplyTarget({ id: 'm-9' })
    f.calls.chatSucceeds = false

    f.state.shareCountdownToChat(countdown)
    assert.equal(f.calls.chat.length, 1)
    assert.equal(f.calls.chat[0].content, `[reply:m-9]${payload}`)
    assert.equal(chatReply.chatReplyingTo.value?.id, 'm-9')

    f.calls.chatSucceeds = true
    f.state.shareCountdownToChat(countdown)
    assert.equal(f.calls.chat.length, 2)
    assert.equal(f.calls.chat[1].content, `[reply:m-9]${payload}`)
    assert.equal(chatReply.chatReplyingTo.value, null)
  } finally { f.scope.stop() }
})
