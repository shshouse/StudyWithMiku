import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as vue from 'vue'
import * as eventBus from '../utils/eventBus.js'

const filename = new URL('../App.vue', import.meta.url)
const rawSource = await readFile(filename, 'utf8')
const { descriptor } = parse(rawSource)
const compiled = compileScript(descriptor, { id: 'app-regression' }).content

const createClassList = (initial = []) => {
  const set = new Set(initial)
  return {
    add: (...names) => names.forEach(n => set.add(n)),
    remove: (...names) => names.forEach(n => set.delete(n)),
    contains: name => set.has(name),
  }
}

const createEventTarget = (initialClasses = []) => {
  const listeners = new Map()
  return {
    style: {},
    classList: createClassList(initialClasses),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event)
    },
    contains(node) {
      return node === this || Boolean(node?._insidePlayer)
    },
    querySelector: () => null,
  }
}

function createAppFixture({ userAgent = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' } = {}) {
  const savedGlobals = Object.fromEntries(
    ['localStorage', 'document', 'window', 'navigator'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  )
  const storage = new Map()
  const docListeners = createEventTarget()
  const winListeners = createEventTarget()
  const playerEl = createEventTarget()
  const listEl = createEventTarget()
  const listOlEl = createEventTarget()
  playerEl.querySelector = (sel) => {
    if (sel === '.aplayer-list ol' || sel === '.aplayer-list') return listOlEl
    return null
  }

  let scrollY = 0
  let activeElement = { tagName: 'BODY' }
  const preloadedBatches = []

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k),
    },
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { userAgent },
  })
  const docObj = {
    visibilityState: 'visible',
    body: { style: {}, scrollTop: 0 },
    documentElement: { scrollTop: 0 },
    get activeElement() { return activeElement },
    set activeElement(v) { activeElement = v },
    getElementById: id => (id === 'aplayer' ? playerEl : null),
    querySelector: () => null,
    addEventListener: (t, fn, opts) => docListeners.addEventListener(t, fn, opts),
    removeEventListener: (t, fn, opts) => docListeners.removeEventListener(t, fn, opts),
    dispatch: (t, ev) => docListeners.dispatch(t, ev),
  }
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: docObj })

  const winObj = {
    location: { origin: 'https://study.mikumod.com' },
    get scrollY() { return scrollY },
    set scrollY(v) { scrollY = v },
    scrollX: 0,
    scrollTo(x, y) { this.scrollX = x; scrollY = y },
    addEventListener: (t, fn, opts) => winListeners.addEventListener(t, fn, opts),
    removeEventListener: (t, fn, opts) => winListeners.removeEventListener(t, fn, opts),
    dispatch: (t, ev) => winListeners.dispatch(t, ev),
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: winObj })

  let apInstance = null
  class FakeAPlayer {
    constructor(options) {
      this.options = options
      this.mode = 'mini'
      this.container = createEventTarget(['aplayer-fixed', 'aplayer-narrow'])
      this.template = { list: listEl, listOl: listOlEl, title: { textContent: '' } }
      this.audio = { paused: true, volume: 1, duration: 0, currentTime: 0 }
      this.events = new Map()
      this.list = {
        index: 0,
        audios: [],
        add: items => { this.list.audios.push(...items) },
        switch: idx => { this.list.index = idx },
        show: () => {
          listEl.classList.remove('aplayer-list-hide')
          this.trigger('listshow')
        },
        hide: () => {
          listEl.classList.add('aplayer-list-hide')
          this.trigger('listhide')
        },
      }
      if (options.listFolded) listEl.classList.add('aplayer-list-hide')
      apInstance = this
    }
    on(event, fn) {
      if (!this.events.has(event)) this.events.set(event, [])
      this.events.get(event).push(fn)
    }
    trigger(event, data) {
      for (const fn of this.events.get(event) || []) fn(data)
    }
    setMode(mode) {
      this.mode = mode
      if (mode === 'mini') this.container.classList.add('aplayer-narrow')
      else this.container.classList.remove('aplayer-narrow')
    }
    destroy() {}
  }

  const mounted = []
  const unmounted = []
  const modules = {
    vue: { ...vue, onMounted: fn => mounted.push(fn), onUnmounted: fn => unmounted.push(fn) },
    '@vueuse/core': { useFullscreen: () => ({ isFullscreen: vue.ref(false), toggle: async () => {} }) },
    './utils/cache.js': { preloadVideos: async urls => { preloadedBatches.push(urls) } },
    './utils/eventBus.js': eventBus,
    './utils/musicPlayback.js': { installMusicPlayback: () => () => {} },
    './utils/aplayerReset.js': { isListSwitchSuppressed: () => false, installAPlayerErrorGuard() {} },
    './composables/useMusic.js': {
      useMusic: () => ({
        songs: vue.ref([{ name: 'Song 1', artist: 'Miku', url: '/1.mp3' }]),
        loadSongs: async () => true,
        loading: vue.ref(false),
        invalidateActiveImportSession() {},
      }),
    },
    './composables/useCrossfade.js': { useCrossfade: () => ({ setupCrossfade() {}, cleanup() {} }) },
    './utils/userSettings.js': { getVideoIndex: () => 0, saveVideoIndex() {}, getMusicIndex: () => 0, saveMusicIndex() {} },
    './components/PomodoroTimer.vue': {},
  }

  const bindings = { FakeAPlayer }
  const code = compiled
    .replace(/^\s*import\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_, clause, path) => {
      const mod = modules[path] || {}
      if (clause.trim().startsWith('{')) {
        for (const item of clause.replace(/[{}]/g, '').split(',')) {
          const [key, alias] = item.trim().split(/\s+as\s+/)
          bindings[alias || key] = mod[key]
        }
      } else {
        bindings[clause.trim()] = mod
      }
      return ''
    })
    .replace(/import\(['"]aplayer['"]\)/g, 'Promise.resolve({ default: FakeAPlayer })')
    .replace('export default', 'return')

  const component = new Function(...Object.keys(bindings), code)(...Object.values(bindings))
  const scope = vue.effectScope()
  const state = scope.run(() => component.setup({}, { expose() {} }))
  eventBus.setHoveringUI(false)

  const cleanup = () => {
    for (const fn of unmounted) fn()
    scope.stop()
    eventBus.setHoveringUI(false)
    for (const [name, desc] of Object.entries(savedGlobals)) {
      if (desc) Object.defineProperty(globalThis, name, desc)
      else delete globalThis[name]
    }
  }

  return {
    state,
    mounted,
    playerEl,
    listEl,
    listOlEl,
    preloadedBatches,
    storage,
    getAPlayer: () => apInstance,
    setScrollY: v => { scrollY = v; docObj.documentElement.scrollTop = v; docObj.body.scrollTop = v },
    getScrollY: () => scrollY,
    setActiveElement: el => { activeElement = el },
    docObj,
    winObj,
    cleanup,
  }
}

test('App scoped styles keep .app-container and .video-background position: fixed so mobile soft keyboard never pushes background up', () => {
  const scopedStyle = descriptor.styles.find(s => s.scoped)?.content || ''
  const appContainerBlock = scopedStyle.match(/\.app-container\s*\{[^}]*\}/)?.[0] || ''
  const videoBgBlock = scopedStyle.match(/\.video-background\s*\{[^}]*\}/)?.[0] || ''
  assert.match(appContainerBlock, /position:\s*fixed/)
  assert.match(videoBgBlock, /position:\s*fixed/)
})

test('touching and scrolling open APlayer song list on phone/tablet never auto-hides after 3s until user taps outside or folds list', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 })
  const fx = createAppFixture()
  try {
    for (const fn of fx.mounted) await fn()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    const ap = fx.getAPlayer()
    assert.ok(ap)

    // User taps miniswitcher to expand normal mode with open song list on tablet/phone
    fx.playerEl.dispatch('touchstart', { target: { _insidePlayer: true } })
    ap.setMode('normal')
    ap.list.show()
    fx.playerEl.dispatch('touchend', { target: { _insidePlayer: true } })

    // User lifts finger and reads song list for 10 seconds -> must stay visible and expanded!
    t.mock.timers.tick(10000)
    await vue.nextTick()
    assert.equal(fx.state.showControls.value, true)
    assert.equal(fx.listEl.classList.contains('aplayer-list-hide'), false)
    assert.equal(ap.mode, 'normal')

    // User swipes/scrolls song list multiple times and pauses another 5 seconds -> still stays open!
    fx.playerEl.dispatch('touchstart', { target: { _insidePlayer: true } })
    fx.playerEl.dispatch('touchmove', { target: { _insidePlayer: true } })
    fx.listOlEl.dispatch('scroll', {})
    fx.playerEl.dispatch('touchcancel', { target: { _insidePlayer: true } })
    t.mock.timers.tick(5000)
    await vue.nextTick()
    assert.equal(fx.state.showControls.value, true)
    assert.equal(fx.listEl.classList.contains('aplayer-list-hide'), false)

    // Even if mobile browser left synthetic mouseenter stuck on #aplayer, touching blank background clears it and hides after 3s
    fx.playerEl.dispatch('mouseenter', {})
    fx.state.onContainerTouchStart({ target: { _insidePlayer: false, closest: () => null } })
    t.mock.timers.tick(3100)
    await vue.nextTick()
    assert.equal(fx.state.showControls.value, false)
    const saved = JSON.parse(fx.storage.get('aplayer_settings') || '{}')
    assert.notEqual(saved.listFolded, true)

    // Tapping container again when hidden wakes controls back up on touch devices
    fx.state.onContainerTouchStart({ target: { _insidePlayer: false } })
    assert.equal(fx.state.showControls.value, true)
  } finally {
    fx.cleanup()
  }
})

test('background video preloading waits until initial active video fires loadeddata instead of competing on mount', async () => {
  const fx = createAppFixture()
  try {
    for (const fn of fx.mounted) await fn()
    await Promise.resolve()
    assert.equal(fx.preloadedBatches.length, 0)

    fx.state.onVideoLoaded(0)
    await Promise.resolve()
    assert.equal(fx.preloadedBatches.length, 1)
    assert.deepEqual(fx.preloadedBatches[0], ['/2.mp4', '/3.mp4'])

    fx.state.onVideoLoaded(0)
    assert.equal(fx.preloadedBatches.length, 1)
  } finally {
    fx.cleanup()
  }
})

test('mobile soft-keyboard blur resets forced document scrollY back to 0 so bottom half never stays black', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fx = createAppFixture()
  try {
    for (const fn of fx.mounted) await fn()
    const inputEl = { tagName: 'INPUT' }
    fx.setActiveElement(inputEl)
    fx.setScrollY(280)

    // Blurring from one input directly into another input must not reset mid-typing
    const nextInput = { tagName: 'TEXTAREA' }
    fx.setActiveElement(nextInput)
    fx.winObj.dispatch('focusout', { target: inputEl })
    t.mock.timers.tick(100)
    assert.equal(fx.getScrollY(), 280)

    // Closing keyboard (blur to body) resets scrollY and document scrollTop to 0
    fx.setActiveElement({ tagName: 'BODY' })
    fx.winObj.dispatch('focusout', { target: nextInput })
    t.mock.timers.tick(100)
    assert.equal(fx.getScrollY(), 0)
    assert.equal(fx.docObj.documentElement.scrollTop, 0)
    assert.equal(fx.docObj.body.scrollTop, 0)
  } finally {
    fx.cleanup()
  }
})
