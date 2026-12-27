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
const message = (n, extra = {}) => ({
  id: `m-${n}`,
  userId: extra.userId ?? 'other',
  content: `message ${n}`,
  createdAt: new Date(1700000000000 + n * 1000).toISOString(),
  ...extra,
})

const replaceGlobal = (t, name, value) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true })
  t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name])
}

const createScrollContainer = (props, { clientHeight = 200, rowHeight = 40 } = {}) => {
  const container = {
    rendered: [...props.messages],
    clientHeight,
    scrollTop: 0,
    get scrollHeight() {
      return this.rendered.length * rowHeight
    },
    scrollTo({ top }) {
      this.scrollTop = top
    },
    querySelector(selector) {
      const match = selector.match(/\[data-mid="(.+)"\]/)
      if (!match) return null
      const idx = this.rendered.findIndex(m => m.id === match[1])
      if (idx === -1) return null
      return { dataset: { mid: match[1] }, offsetTop: idx * rowHeight, offsetHeight: rowHeight }
    },
    querySelectorAll(selector) {
      if (selector !== '[data-mid]') return []
      return this.rendered.map((m, idx) => ({
        dataset: { mid: m.id },
        offsetTop: idx * rowHeight,
        offsetHeight: rowHeight,
      }))
    },
  }
  return container
}

const mountPanel = async (t, { storedEntries = [], containerOptions, ...values } = {}) => {
  let app
  t.after(() => app?.unmount())
  const stored = new Map(storedEntries)
  replaceGlobal(t, 'localStorage', {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: key => stored.delete(key),
  })
  replaceGlobal(t, 'document', { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' })
  replaceGlobal(t, 'window', { addEventListener() {}, removeEventListener() {} })
  replaceGlobal(t, 'CSS', { escape: value => value })
  const props = Vue.reactive({
    messages: [message(1), message(2)],
    isLoggedIn: true,
    currentUserId: 'me',
    sendMessage: () => true,
    ...values,
  })
  const container = createScrollContainer(props, containerOptions)
  ChatPanel.render = (ctx) => {
    container.rendered = [...ctx.$props.messages]
    return Vue.h('div')
  }
  let instance
  app = renderer.createApp({ render: () => Vue.h(ChatPanel, { ...props, ref: value => { instance = value } }) })
  app.mount({})
  const state = instance.$.setupState
  state.chatMessagesRef = container
  await settle()
  return { state, props, container, stored }
}

test('incoming messages auto-scroll when the previous latest was seen, at bottom, and page is visible', async t => {
  const list = Array.from({ length: 10 }, (_, i) => message(i + 1))
  const { state, props, container } = await mountPanel(t, { messages: list })
  assert.equal(container.scrollTop, container.scrollHeight)
  assert.equal(state.unreadCount, 0)
  const atBottomScrollTop = container.scrollHeight - container.clientHeight
  container.scrollTop = atBottomScrollTop
  state.handleScroll()
  assert.equal(state.showJumpToBottom, false)

  props.messages = [...list, message(11)]
  await settle()
  assert.equal(container.scrollTop, container.scrollHeight)
  assert.equal(state.unreadCount, 0)
  assert.equal(state.unreadBadgeText, '0')
  assert.equal(state.showJumpToBottom, false)
})

test('incoming messages do not auto-scroll when the user has unseen messages', async t => {
  const list = Array.from({ length: 10 }, (_, i) => message(i + 1))
  const m3 = message(3)
  const { state, props, container } = await mountPanel(t, {
    messages: list,
    storedEntries: [
      ['study_chat_last_seen_id', JSON.stringify({ id: m3.id, ts: Date.parse(m3.createdAt) })],
    ],
  })
  assert.ok(state.unreadCount > 0)
  const atBottomScrollTop = container.scrollHeight - container.clientHeight
  container.scrollTop = atBottomScrollTop
  // Deliberately skip handleScroll: physically at the bottom, but the unread backlog is still unseen.
  props.messages = [...list, message(11)]
  await settle()
  assert.equal(container.scrollTop, atBottomScrollTop)
  assert.equal(state.showJumpToBottom, true)
})

test('incoming messages keep the reading position while the page is hidden', async t => {
  const list = Array.from({ length: 10 }, (_, i) => message(i + 1))
  const { state, props, container } = await mountPanel(t, { messages: list })
  const atBottomScrollTop = container.scrollHeight - container.clientHeight
  container.scrollTop = atBottomScrollTop
  state.handleScroll()
  document.visibilityState = 'hidden'

  props.messages = [...list, message(11)]
  await settle()
  assert.equal(container.scrollTop, atBottomScrollTop)
  assert.equal(state.unreadCount, 1)
  assert.equal(state.unreadBadgeText, '1')
  assert.equal(state.showJumpToBottom, true)
})

test('sending own message scrolls to bottom and marks own confirmed message read', async t => {
  const list = Array.from({ length: 10 }, (_, i) => message(i + 1))
  const { state, props, container } = await mountPanel(t, { messages: list })
  container.scrollTop = 0
  state.handleScroll()
  state.chatInput = 'hello Miku'
  state.submit()
  await settle()
  assert.equal(container.scrollTop, container.scrollHeight)

  props.messages = [...list, message(11, { userId: 'me', content: 'hello Miku' })]
  await settle()
  assert.equal(container.scrollTop, container.scrollHeight)
  assert.equal(state.unreadCount, 0)
})

test('reopening after leaving at bottom anchors last seen message at bottom edge without skipping offline arrivals', async t => {
  const m10 = message(10)
  const list = Array.from({ length: 25 }, (_, i) => message(i + 1))
  const { state, container } = await mountPanel(t, {
    messages: list,
    storedEntries: [
      ['study_chat_last_seen_id', JSON.stringify({ id: m10.id, ts: Date.parse(m10.createdAt) })],
    ],
  })
  // m-10 is at index 9: offsetTop=360, offsetHeight=40, clientHeight=200 => bottom edge scrollTop=200
  assert.equal(container.scrollTop, 200)
  assert.equal(state.unreadCount, 15)
  assert.equal(state.unreadBadgeText, '15')
  assert.equal(state.showJumpToBottom, true)
})

test('offline backlog over 99 fetches catchup page, shows 99+, and counts down live while scrolling down', async t => {
  const loadMoreLimits = []
  const oldMsg = message(1)
  const initial50 = Array.from({ length: 50 }, (_, i) => message(102 + i))
  const isLoading = Vue.ref(false)
  const { state, props, container } = await mountPanel(t, {
    messages: initial50,
    hasMore: true,
    isLoadingMore: isLoading,
    loadMore: limit => { loadMoreLimits.push(limit); isLoading.value = true; return true },
    storedEntries: [
      ['study_chat_last_seen_id', JSON.stringify({ id: oldMsg.id, ts: Date.parse(oldMsg.createdAt) })],
    ],
  })
  assert.deepEqual(loadMoreLimits, [100])

  // A live arrival while catchup chunk is still in flight must not prematurely finalize initialization
  props.messages = [...initial50, message(152)]
  await settle()
  assert.equal(state.unreadCount, 51)

  const older100 = Array.from({ length: 100 }, (_, i) => message(2 + i))
  props.messages = [...older100, ...initial50, message(152)]
  isLoading.value = false
  await settle()
  assert.equal(container.scrollTop, 0)
  assert.equal(state.unreadCount, 151)
  assert.equal(state.unreadBadgeText, '99+')

  // Scroll down so index 51 (m-53, bottom=52*40=2080) enters bottom of 200px viewport => scrollTop=1880
  container.scrollTop = 1880
  state.handleScroll()
  assert.equal(state.unreadCount, 99)
  assert.equal(state.unreadBadgeText, '99')

  // Scroll down one more message (index 52, bottom=53*40=2120 => scrollTop=1920)
  container.scrollTop = 1920
  state.handleScroll()
  assert.equal(state.unreadCount, 98)
  assert.equal(state.unreadBadgeText, '98')

  // Scroll all the way to bottom (151*40 - 200 = 5840)
  container.scrollTop = 5840
  state.handleScroll()
  assert.equal(state.unreadCount, 0)
  assert.equal(state.showJumpToBottom, false)
})

test('new messages count as unread while hidden when the retained window stays at 500 without losing read position', async t => {
  const list = Array.from({ length: 500 }, (_, n) => message(n + 1))
  const { state, props, container } = await mountPanel(t, {
    messages: list,
    storedEntries: [
      ['study_chat_last_seen_id', JSON.stringify({ id: 'm-500', ts: Date.parse(list[499].createdAt) })],
    ],
  })
  assert.equal(state.unreadCount, 0)
  document.visibilityState = 'hidden'
  const beforeScrollTop = container.scrollTop
  props.messages = [...props.messages.slice(1), message(501)]
  await settle()
  assert.equal(state.unreadCount, 1)
  assert.equal(container.scrollTop, Math.max(0, beforeScrollTop - 40))
})

test('loading earlier history does not create unread arrivals', async t => {
  const list = [message(2), message(3)]
  const { state, props } = await mountPanel(t, { messages: list })
  assert.equal(state.unreadCount, 0)
  props.messages = [message(1), ...props.messages]
  await settle()
  assert.equal(state.unreadCount, 0)
})

test('scrolling up past read messages does not inflate unreadCount or move lastSeen backward', async t => {
  const list = Array.from({ length: 10 }, (_, i) => message(i + 1))
  const { state, props, container } = await mountPanel(t, { messages: list })
  container.scrollTop = 200
  state.handleScroll()
  assert.equal(state.unreadCount, 0)

  container.scrollTop = 0
  state.handleScroll()
  assert.equal(state.unreadCount, 0)
  assert.equal(state.showJumpToBottom, true)

  props.messages = [...list, message(11), message(12)]
  await settle()
  assert.equal(container.scrollTop, 0)
  assert.equal(state.unreadCount, 2)

  // Scroll down so m-11 (index 10, bottom=440) is visible => scrollTop=240
  container.scrollTop = 240
  state.handleScroll()
  assert.equal(state.unreadCount, 1)
})

test('fresh page mount with empty messages waits for initial history before restoring last seen position', async t => {
  const m10 = message(10)
  const { state, props, container } = await mountPanel(t, {
    messages: [],
    storedEntries: [
      ['study_chat_last_seen_id', JSON.stringify({ id: m10.id, ts: Date.parse(m10.createdAt) })],
    ],
  })
  props.messages = Array.from({ length: 25 }, (_, i) => message(i + 1))
  await settle()
  assert.equal(container.scrollTop, 200)
  assert.equal(state.unreadCount, 15)
  assert.equal(state.showJumpToBottom, true)
})

test('failed drafts restore editable text back into empty input box without clobbering occupied input', async t => {
  const dismissed = []
  const list = [message(1), message(2)]
  const { state, props } = await mountPanel(t, {
    messages: list,
    failedDrafts: [],
    dismissFailed: id => dismissed.push(id),
  })
  props.failedDrafts = [{ clientId: 'f-1', content: '[reply:m-1]发送失败的文字', error: '发送超时，请重试' }]
  await settle()
  assert.deepEqual(dismissed, ['f-1'])
  assert.equal(state.chatInput, '发送失败的文字')
  assert.equal(state.replyingTo?.id, 'm-1')
  assert.equal(state.localFailedError, '发送超时，请重试')

  state.chatInput = '正在写别的内容'
  props.failedDrafts = [{ clientId: 'f-2', content: '另一条失败消息', error: '发送失败' }]
  await settle()
  assert.deepEqual(dismissed, ['f-1', 'f-2'])
  assert.equal(state.chatInput, '正在写别的内容')
})
