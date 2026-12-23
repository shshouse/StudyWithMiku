import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isListSwitchSuppressed,
  replaceAPlayerSongs,
  installAPlayerErrorGuard,
} from './aplayerReset.js'

const createFakePlayer = (initialSongs = []) => {
  const listeners = new Map()
  const player = {
    paused: false,
    playCalls: 0,
    pauseCalls: 0,
    list: {
      audios: [...initialSongs],
      index: initialSongs.length ? 0 : -1,
      clear() {
        this.audios = []
      },
      add(songs) {
        this.audios.push(...songs)
        player.events.trigger('listadd')
      },
      switch(idx) {
        this.index = idx
        player.events.trigger('listswitch', { index: idx })
      },
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
    },
    events: {
      trigger(event, payload) {
        for (const fn of (listeners.get(event) || [])) {
          fn(payload)
        }
      },
    },
    pause() {
      this.paused = true
      this.pauseCalls++
    },
    play() {
      this.paused = false
      this.playCalls++
    },
  }
  return player
}

test('replaceAPlayerSongs cancels pending error skip under suppression without leaking synthetic listswitch', () => {
  const ap = createFakePlayer([{ name: 'Old 1' }, { name: 'Old 2' }])
  const observedSwitches = []
  ap.on('listswitch', (e) => {
    if (isListSwitchSuppressed(ap)) return
    observedSwitches.push(e.index)
  })

  replaceAPlayerSongs(ap, [{ name: 'New 1' }, { name: 'New 2' }], { switchIndex: 1, autoPlay: true })

  assert.equal(ap.pauseCalls, 1)
  assert.equal(ap.playCalls, 1)
  assert.equal(ap.list.audios.length, 2)
  assert.deepEqual(observedSwitches, [1])
})

test('installAPlayerErrorGuard trips at threshold, resets budget after pause, and ignores empty-list errors', () => {
  const ap = createFakePlayer([{ name: 'A' }, { name: 'B' }, { name: 'C' }])
  const toasts = []
  let breakCount = 0

  installAPlayerErrorGuard(ap, {
    maxThreshold: 3,
    onErrorToast: (msg) => toasts.push(msg),
    onCircuitBreak: () => { breakCount++ },
  })

  ap.events.trigger('error')
  ap.events.trigger('error')
  assert.equal(ap.paused, false)
  assert.equal(toasts.length, 2)

  // 3rd consecutive failure trips circuit breaker
  ap.events.trigger('error')
  assert.equal(ap.paused, true)
  assert.equal(breakCount, 1)
  assert.equal(toasts[2], '歌曲连续加载失败，已暂停播放')

  // Manual click on another failing song after pause gets a fresh retry budget instead of immediate re-trip
  ap.paused = false
  ap.events.trigger('error')
  assert.equal(ap.paused, false)
  assert.equal(toasts[3], '当前歌曲加载失败，正在尝试下一首…')

  // Empty playlist error after list.clear() is ignored
  ap.list.clear()
  ap.events.trigger('error')
  assert.equal(toasts.length, 4)
})

test('installAPlayerErrorGuard uses accurate singular message for 1-song playlist', () => {
  const ap = createFakePlayer([{ name: 'Only Song' }])
  const toasts = []
  installAPlayerErrorGuard(ap, {
    onErrorToast: (msg) => toasts.push(msg),
  })

  ap.events.trigger('error')
  assert.deepEqual(toasts, ['当前歌曲加载失败，已暂停播放'])
})
