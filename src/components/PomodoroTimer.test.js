import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as vue from 'vue'
import * as settings from '../utils/userSettings.js'

const filename = new URL('./PomodoroTimer.vue', import.meta.url)
const { descriptor } = parse(await readFile(filename, 'utf8'))
const compiled = compileScript(descriptor, { id: 'timer-regression' }).content

function fixture({ loggedIn = false, owner = '', fetchFails = false } = {}) {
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
  const calls = { sync: 0, sound: 0, musicIn: 0, musicOut: 0 }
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
    '../composables/useStudyAuth.js': {
      useStudyAuth: () => ({ token: vue.ref(loggedIn ? 'token' : ''), username: vue.ref('B'), userId: vue.ref(loggedIn ? 'B' : ''), tokenUserChanged: vue.ref(false), sessionExpired: vue.ref(false), isLoggedIn: vue.ref(loggedIn), isTokenExpired: () => false, clearTokenUserChanged() {} }),
      getTokenUserId: () => 'B',
    },
    '../composables/useOnlineCount.js': { useOnlineCount: () => ({ messages: vue.ref([]) }) },
    '../composables/useGeoLocation.js': { useGeoLocation: () => ({ location: vue.ref(''), detect() {} }) },
    '../composables/useUserProfiles.js': { useUserProfiles: () => ({ profiles: {}, ensureProfiles() {} }) },
    '../composables/useMusic.js': { useMusic: () => ({ playlistId: vue.ref('1'), platform: vue.ref('netease'), bitrate: vue.ref('320'), customPlaylists: vue.ref([]), songs: vue.ref([]), isImportPlatform: () => false }) },
    '../utils/playlistId.js': { extractPlaylistId: value => ({ id: value, platform: '' }) },
    '../utils/aplayerReset.js': { replaceAPlayerSongs() {} },
    '../composables/useStudySync.js': { useStudySync: () => ({ syncStatus: vue.ref('idle'), lastSyncTime: vue.ref(null), fetchRemoteData: () => failOr(null), fetchCalendar: () => failOr({ dailyLog: {}, plans: {} }), syncOnLogin: () => failOr({}), syncCalendar: async () => calendar, pushAll: () => { calls.sync++; return Promise.resolve() } }) },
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
  return { state, values, calls, mounted, scope, countdowns, getCalendar: () => calendar }
}

test('idle-hide switch and restored timer mode/volume persist without errors', async () => {
  const f = fixture()
  try {
    f.state.hidePomodoroOnIdle.value = true
    await vue.nextTick()
    assert.equal(settings.getPomodoroSettings().hidePomodoroOnIdle, true)
    f.state.applyRemoteData({ settings: { timerMode: 'stopwatch', notificationVolume: 0.2 } })
    await vue.nextTick()
    assert.equal(f.state.timerMode.value, 'stopwatch')
    assert.equal(f.state.notificationVolume.value, 0.2)
    assert.equal(settings.getPomodoroSettings().timerMode, 'stopwatch')
    assert.equal(settings.getPomodoroSettings().notificationVolume, 0.2)
    assert.deepEqual(f.countdowns.value, [])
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

test('returning after multiple phases does not replay music or notification sounds', t => {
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
    t.mock.timers.setTime(Date.now() + 30000)
    document.visibilityState = 'visible'
    f.state.handleVisibilityChange()
    assert.equal(f.calls.musicIn, 0)
    assert.equal(f.calls.musicOut, 0)
    assert.equal(f.calls.sound, sounds)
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

test('account mismatch clears private data before a failing fetch and blocks upload', async t => {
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
    f.state.triggerSync()
    t.mock.timers.tick(3000)
    assert.equal(f.calls.sync, 0)
  } finally { console.error = error; f.scope.stop() }
})

test('manual sync retries account loading after a transient network failure', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100000 })
  const f = fixture({ loggedIn: true, fetchFails: true })
  const error = console.error
  try {
    console.error = () => {}
    await f.state.loadAccountData()
    assert.equal(f.state.accountDataReady.value, false)
    // Retry must reach the network path, even while readiness is false.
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
