import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as Vue from 'vue'
import { parse, compileScript } from '@vue/compiler-sfc'
import * as stickers from '../data/stickers.js'
import * as musicShare from '../data/musicShare.js'
import * as replies from '../data/replyMessage.js'

const source = readFileSync(new URL('./ChatPanel.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const script = compileScript(descriptor, { id: 'chat-panel-test', genDefaultAs: '__component' }).content
  .replace(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"];?/g,
    (_, names, path) => `const { ${names} } = ${path === 'vue' ? 'Vue' : 'dependencies'};`)
const ChatPanel = new Function('Vue', 'dependencies', `${script}; return __component`)(Vue, {
  ...stickers, ...musicShare, ...replies,
  getActiveMetingApi: () => '', getCountdownDays: () => 0,
  useGeoLocation: () => ({ location: Vue.ref(''), detect() {} }),
})
ChatPanel.render = () => Vue.h('div')
const renderer = Vue.createRenderer({ createElement: () => ({}), createText: () => ({}), createComment: () => ({}), insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {}, parentNode: () => null, nextSibling: () => null })
const settle = async () => { await Vue.nextTick(); await Vue.nextTick(); await Vue.nextTick() }
const message = n => ({ id: `m-${n}`, content: `message ${n}`, createdAt: new Date(1700000000000 + n * 1000).toISOString() })

const replaceGlobal = (t, name, value) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
  t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name])
}

const mountPanel = async (t, values = {}) => {
  let app
  t.after(() => app?.unmount())
  const stored = new Map([
    ['study_chat_last_seen_id', 'evicted-message'],
    ['study_chat_scroll_position', JSON.stringify({ scrollTop: 0, lastSeenId: 'evicted-message' })],
  ])
  replaceGlobal(t, 'localStorage', { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) })
  replaceGlobal(t, 'document', { addEventListener() {}, removeEventListener() {} })
  replaceGlobal(t, 'window', { addEventListener() {}, removeEventListener() {} })
  replaceGlobal(t, 'CSS', { escape: value => value })
  const props = Vue.reactive({ messages: [message(1), message(2)], sendMessage: () => true, ...values })
  let instance
  app = renderer.createApp({ render: () => Vue.h(ChatPanel, { ...props, ref: value => { instance = value } }) })
  app.mount({})
  const state = instance.$.setupState
  state.chatMessagesRef = { scrollHeight: 1000, clientHeight: 100, scrollTop: 0, querySelector: () => null, querySelectorAll: () => [] }
  await settle()
  return { state, props }
}

test('missing stored last-seen marker counts all retained messages as unread', async t => {
  const { state } = await mountPanel(t)
  assert.equal(state.autoScrollPending, false)
  assert.equal(state.unreadCount, 2)
})

test('new messages count as unread when the retained window stays at 500', async t => {
  const { state, props } = await mountPanel(t, { messages: Array.from({ length: 500 }, (_, n) => message(n + 1)) })
  state.unreadCount = 0
  props.messages = [...props.messages.slice(1), message(501)]
  await settle()
  assert.equal(state.unreadCount, 1)
  props.messages = props.messages.map(item => ({ ...item }))
  await settle()
  assert.equal(state.unreadCount, 1)
})

test('loading earlier history does not create unread arrivals', async t => {
  const { state, props } = await mountPanel(t)
  state.unreadCount = 0
  props.messages = [message(0), ...props.messages]
  await settle()
  assert.equal(state.unreadCount, 0)
})

test('failed drafts preserve occupied input and retry via retryFailed with clientId when provided', async t => {
  const retried = []
  let accepted = false
  const draft = { clientId: 'failed-1', content: '[reply:m-1][sticker:5]', location: '上海', error: 'failed' }
  const { state, props } = await mountPanel(t, {
    failedDrafts: [],
    retryFailed: id => { if (accepted) retried.push(id); return accepted },
  })
  state.chatInput = 'still writing'
  props.failedDrafts = [draft]
  await settle()
  assert.equal(state.chatInput, 'still writing')
  state.retryFailedDraft(draft)
  assert.deepEqual(retried, [])
  accepted = true
  state.retryFailedDraft(draft)
  assert.deepEqual(retried, ['failed-1'])
  assert.equal(state.chatInput, 'still writing')
})

test('scrolling up past read messages does not inflate unreadCount or move lastSeenMessageId backward', async t => {
  const list = Array.from({ length: 5 }, (_, i) => message(i + 1))
  const { state, props } = await mountPanel(t, { messages: list })
  let visibleId = 'm-5'
  state.chatMessagesRef = {
    scrollHeight: 1000,
    clientHeight: 200,
    scrollTop: 800,
    getBoundingClientRect: () => ({ top: 0, bottom: 200 }),
    querySelector: () => null,
    querySelectorAll: selector => selector === '[data-mid]'
      ? [{ dataset: { mid: visibleId }, getBoundingClientRect: () => ({ top: 10, bottom: 50 }) }]
      : [],
  }
  state.handleScroll()
  assert.equal(state.unreadCount, 0)
  assert.equal(localStorage.getItem('study_chat_last_seen_id'), 'm-5')

  visibleId = 'm-2'
  state.chatMessagesRef.scrollTop = 100
  state.handleScroll()
  assert.equal(state.unreadCount, 0)
  assert.equal(localStorage.getItem('study_chat_last_seen_id'), 'm-5')

  props.messages = [...list, message(6), message(7)]
  await settle()
  assert.equal(state.unreadCount, 2)

  visibleId = 'm-6'
  state.chatMessagesRef.scrollTop = 500
  state.handleScroll()
  assert.equal(state.unreadCount, 1)
  assert.equal(localStorage.getItem('study_chat_last_seen_id'), 'm-6')
})
