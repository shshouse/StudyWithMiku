import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as vue from 'vue'

const filename = new URL('./FloatingChatWindow.vue', import.meta.url)
const rawSource = await readFile(filename, 'utf8')
const { descriptor } = parse(rawSource)
const compiled = compileScript(descriptor, { id: 'floating-chat-regression' }).content

function mountFloatingChat({ innerWidth = 390, innerHeight = 844 } = {}) {
  const savedGlobals = Object.fromEntries(
    ['localStorage', 'window'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
  )
  const storage = new Map()
  const winListeners = new Map()
  const vvListeners = new Map()

  const visualViewport = {
    width: innerWidth,
    height: innerHeight,
    offsetTop: 0,
    addEventListener(type, fn) {
      if (!vvListeners.has(type)) vvListeners.set(type, new Set())
      vvListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      vvListeners.get(type)?.delete(fn)
    },
    dispatch(type) {
      for (const fn of vvListeners.get(type) || []) fn()
    },
  }

  const winObj = {
    innerWidth,
    innerHeight,
    visualViewport,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn)
    },
    dispatch(type) {
      for (const fn of winListeners.get(type) || []) fn()
    },
  }

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
    },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: winObj })

  const mounted = []
  const unmounted = []
  const modules = {
    vue: { ...vue, onMounted: fn => mounted.push(fn), onUnmounted: fn => unmounted.push(fn) },
    './ChatPanel.vue': {},
  }
  const bindings = {}
  const code = compiled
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
    .replace('export default', 'return')

  const component = new Function(...Object.keys(bindings), code)(...Object.values(bindings))
  const scope = vue.effectScope()
  const state = scope.run(() => component.setup({ sendMessage: () => true, windowOrder: 1600 }, { emit() {}, expose() {} }))
  for (const fn of mounted) fn()

  const cleanup = () => {
    for (const fn of unmounted) fn()
    scope.stop()
    for (const [name, desc] of Object.entries(savedGlobals)) {
      if (desc) Object.defineProperty(globalThis, name, desc)
      else delete globalThis[name]
    }
  }

  return { state, winObj, visualViewport, storage, cleanup }
}

test('mobile soft keyboard shrinking visualViewport/innerHeight lifts FloatingChatWindow temporarily and restores exact bottom position when closed', () => {
  const fx = mountFloatingChat({ innerWidth: 390, innerHeight: 844 })
  try {
    // Initial default layout sits near bottom-right: y = 844 - 380 - 12 = 452
    assert.equal(fx.state.containerStyle.value.top, '452px')
    assert.equal(fx.state.containerStyle.value.height, '380px')

    // Mobile keyboard opens (shrinking both innerHeight and visualViewport.height to 360px)
    fx.winObj.innerHeight = 360
    fx.visualViewport.height = 360
    fx.winObj.dispatch('resize')
    fx.visualViewport.dispatch('resize')

    const openTop = Number.parseFloat(fx.state.containerStyle.value.top)
    const openHeight = Number.parseFloat(fx.state.containerStyle.value.height)
    assert.ok(openTop + openHeight <= 360 - 12, `expected chat window bottom (${openTop + openHeight}) <= 348`)

    // Mobile keyboard closes (viewport restores to 844px) -> window returns to original bottom 452px / 380px!
    fx.winObj.innerHeight = 844
    fx.visualViewport.height = 844
    fx.winObj.dispatch('resize')
    fx.visualViewport.dispatch('resize')

    assert.equal(fx.state.containerStyle.value.top, '452px')
    assert.equal(fx.state.containerStyle.value.height, '380px')
  } finally {
    fx.cleanup()
  }
})
