import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as Vue from 'vue'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { useChatOutbox } from '../composables/useChatOutbox.js'
import * as stickers from '../data/stickers.js'
import * as musicShare from '../data/musicShare.js'
import * as replies from '../data/replyMessage.js'

const source = readFileSync(new URL('./ChatPanel.vue', import.meta.url), 'utf8')
const { descriptor } = parse(source)
const compiled = compileScript(descriptor, { id: 'chat-panel-test', genDefaultAs: '__component' })
const script = compiled.content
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
  replaceGlobal(t, 'document', { addEventListener() {}, removeEventListener() {} })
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

test('incoming messages from others never auto-scroll even when already at bottom', async t => {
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

test('new messages count as unread when the retained window stays at 500 without losing read position', async t => {
  const list = Array.from({ length: 500 }, (_, n) => message(n + 1))
  const { state, props, container } = await mountPanel(t, {
    messages: list,
    storedEntries: [
      ['study_chat_last_seen_id', JSON.stringify({ id: 'm-500', ts: Date.parse(list[499].createdAt) })],
    ],
  })
  assert.equal(state.unreadCount, 0)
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

const range = (start, end) => Array.from({ length: end - start + 1 }, (_, i) => message(start + i))

test('refresh after paging preserves the first visible message and its clipped offset across history windows', async t => {
  let storedEntries
  await t.test('page back, then leave m-71 partially visible', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { state, props, container, stored } = await mountPanel(t, {
      messages: range(51, 100), hasMore: true, loadMore: t.mock.fn(() => true),
    })
    container.scrollTop = 10
    state.handleScroll()
    assert.equal(props.loadMore.mock.callCount(), 1)
    props.messages = range(1, 100)
    await settle()
    container.scrollTop = 2813
    state.handleScroll()
    t.mock.timers.tick(350)
    storedEntries = new Map(stored)
    const saved = JSON.parse(storedEntries.get('study_chat_scroll_position'))
    assert.deepEqual(saved.anchor, { id: 'm-71', offset: -13 })
    assert.equal(saved.lastSeenId, 'm-100')
  })

  for (const latest of [100, 110]) {
    await t.test(`reopen latest 50 ending at m-${latest}`, async t => {
      const { state, props, container, stored } = await mountPanel(t, {
        messages: [], hasMore: true, storedEntries,
      })
      props.messages = range(latest - 49, latest)
      await settle()
      assert.equal(container.scrollTop, (71 - (latest - 49)) * 40 + 13)
      assert.equal(container.rendered[Math.floor(container.scrollTop / 40)].id, 'm-71')
      state.handleScroll()
      await settle()
      assert.equal(state.unreadCount, latest - 100)
      assert.equal(JSON.parse(stored.get('study_chat_last_seen_id')).id, 'm-100')
    })
  }
})

for (const cache of [
  { anchor: { id: 'm-41', offset: -8 } }, // no longer in the first page
  { scrollTop: 2800 }, // pixel-only record from an older version
]) {
  test(`missing scroll anchor falls back to the read boundary: ${JSON.stringify(cache)}`, async t => {
    const { state, container } = await mountPanel(t, {
      messages: range(61, 110),
      storedEntries: [['study_chat_scroll_position', JSON.stringify({
        ...cache, wasAtBottom: false, lastSeenId: 'm-100', lastSeenTs: Date.parse(message(100).createdAt),
      })]],
    })
    assert.equal(container.scrollTop, 1400)
    assert.equal(state.unreadCount, 10)
  })
}

test('a delayed restore event at the bottom does not mark messages read; user scrolling still does', async t => {
  const seen = JSON.stringify({ id: 'm-100', ts: Date.parse(message(100).createdAt) })
  const { state, container, stored } = await mountPanel(t, {
    messages: range(61, 110),
    // A taller viewport now reaches the bottom from the saved anchor.
    containerOptions: { clientHeight: 600 },
    storedEntries: [
      ['study_chat_last_seen_id', seen],
      ['study_chat_scroll_position', JSON.stringify({ wasAtBottom: false, anchor: { id: 'm-96', offset: 0 } })],
    ],
  })
  assert.equal(container.scrollTop, container.scrollHeight - container.clientHeight)
  let frame
  replaceGlobal(t, 'requestAnimationFrame', cb => { frame = cb; return 1 })
  state.handleScroll()
  await settle()
  frame()
  assert.equal(state.unreadCount, 10)
  assert.equal(stored.get('study_chat_last_seen_id'), seen)
  container.scrollTop -= 40
  state.handleScroll()
  frame()
  assert.equal(state.lastSeenMessageId, 'm-109')
  assert.equal(state.unreadCount, 1)
  container.scrollTop += 40
  state.handleScroll()
  frame()
  assert.equal(state.unreadCount, 0)
  assert.equal(state.lastSeenMessageId, 'm-110')
})

// Render the SFC to VNodes to exercise the actual draft controls, not a copy of their handlers.
const draftButtons = (t, state, props) => {
  const { code, errors } = compileTemplate({
    id: 'chat-panel-test', source: descriptor.template.content, filename: 'ChatPanel.vue',
    compilerOptions: { mode: 'function', bindingMetadata: compiled.bindings },
  })
  assert.deepEqual(errors, [])
  const render = new Function('Vue', code)(Vue)
  const buttons = []
  const collect = node => {
    if (node?.type === 'button') buttons.push(node)
    if (Array.isArray(node?.children)) node.children.forEach(collect)
  }
  const app = renderer.createApp({ render() {
    buttons.length = 0
    collect(render({}, [], props, state))
    return Vue.h('div')
  } })
  app.mount({})
  t.after(() => app.unmount())
  return label => buttons.find(button => button.children === label)?.props
}

const timeoutDraft = async (t, compose) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const panel = await mountPanel(t, { isAuthenticated: true, isConnected: true })
  const { state, props } = panel
  const sent = []
  const queue = useChatOutbox({
    currentUserId: () => 'me', canSend: () => true,
    send(payload) { sent.push(payload.content); return true },
  })
  props.sendMessage = queue.enqueue
  props.failedDrafts = queue.failedDrafts
  props.dismissFailed = queue.dismissFailed
  props.pendingMessages = queue.pendingMessages
  await settle()
  state.chatInput = 'original-A'
  state.submit()
  await settle()
  compose?.(state, props)
  for (let attempt = 0; attempt < 3; attempt++) {
    t.mock.timers.tick(10000)
    await settle()
  }
  assert.deepEqual(sent, ['original-A', 'original-A', 'original-A'])
  assert.deepEqual(queue.pendingMessages.value, [])
  return { ...panel, sent, queue }
}

test('timeout automatically restores plain text to an idle composer without sending it', async t => {
  const { state, queue, sent } = await timeoutDraft(t)
  assert.deepEqual(queue.failedDrafts.value, [])
  assert.equal(state.chatInput, 'original-A')
  assert.equal(state.replyingTo, null)
  assert.equal(state.localFailedError, '发送超时，请重试')
  state.submit()
  assert.equal(sent[3], 'original-A')
})

test('busy composer keeps both texts: send B normally, then explicitly restore A', async t => {
  const { state, props, sent, queue } = await timeoutDraft(t, state => { state.chatInput = 'draft-B' })
  const button = draftButtons(t, state, props)
  assert.equal(button('恢复').disabled, true)
  state.restoreFailedDraft(state.failedMessages[0])
  assert.equal(state.chatInput, 'draft-B')
  assert.equal(queue.failedDrafts.value[0].content, 'original-A')
  state.submit()
  await settle()
  assert.equal(sent[3], 'draft-B')
  assert.equal(state.chatInput, '')
  assert.equal(button('恢复').disabled, false)
  button('恢复').onClick()
  await settle()
  assert.equal(state.chatInput, 'original-A')
  assert.equal(state.replyingTo, null)
  assert.deepEqual(queue.failedDrafts.value, [])
  assert.equal(sent.length, 4)
})

test('an empty reply is occupied: timeout cannot attach A to another reply, discard preserves it', async t => {
  const { state, props, sent, queue } = await timeoutDraft(t, (state, props) => state.startReply(props.messages[1]))
  assert.equal(state.chatInput, '')
  assert.equal(state.replyingTo.id, 'm-2')
  state.submit()
  assert.equal(sent.length, 3)
  assert.equal(queue.failedDrafts.value[0].content, 'original-A')
  const button = draftButtons(t, state, props)
  assert.equal(button('恢复').disabled, true)
  button('丢弃').onClick()
  await settle()
  assert.deepEqual(queue.failedDrafts.value, [])
  state.chatInput = 'reply-B'
  state.submit()
  assert.equal(sent[3], '[reply:m-2]reply-B')
})

test('failed replies preserve their target, including when it is outside loaded history', async t => {
  const sent = []
  const { state, props } = await mountPanel(t, {
    failedDrafts: [],
    sendMessage: text => sent.push(text),
    dismissFailed: id => { props.failedDrafts = props.failedDrafts.filter(item => item.clientId !== id) },
  })
  props.failedDrafts = [
    { clientId: 'f-1', content: '[reply:m-1]first' },
    { clientId: 'f-2', content: '[reply:m-99]second' },
  ]
  await settle()
  assert.equal(state.chatInput, 'first')
  assert.equal(state.replyingTo.id, 'm-1')
  assert.deepEqual(props.failedDrafts.map(item => item.clientId), ['f-2'])
  state.submit()
  await settle()
  state.restoreFailedDraft(state.failedMessages[0])
  assert.equal(state.chatInput, 'second')
  assert.equal(state.replyingTo.id, 'm-99')
  state.submit()
  assert.deepEqual(sent, ['[reply:m-1]first', '[reply:m-99]second'])
})

test('IME composition and clearing the input never consume waiting drafts', async t => {
  const { state, props } = await mountPanel(t, { failedDrafts: [] })
  state.isComposing = true
  props.failedDrafts = [{ clientId: 'f-1', content: 'failed' }]
  await settle()
  assert.equal(state.chatInput, '')
  state.isComposing = false
  state.chatInput = '新内容'
  await settle()
  state.chatInput = ''
  await settle()
  assert.equal(state.chatInput, '')
  assert.equal(state.failedMessages[0].text, 'failed')
})

test('sticker failure can be retried without changing the composer, and only clears on acceptance', async t => {
  const dismissed = []
  const sent = []
  const { state, props } = await mountPanel(t, {
    isAuthenticated: true, isConnected: true,
    failedDrafts: [{ clientId: 'f-1', content: '[sticker:1]' }],
    dismissFailed: id => dismissed.push(id),
    sendMessage: text => sent.push(text) > 1,
  })
  assert.equal(state.chatInput, '')
  state.chatInput = 'draft-B'
  state.startReply(props.messages[1])
  const button = draftButtons(t, state, props)
  button('重试').onClick()
  assert.deepEqual(dismissed, [])
  button('重试').onClick()
  await settle()
  assert.deepEqual(dismissed, ['f-1'])
  assert.deepEqual(sent, ['[sticker:1]', '[sticker:1]'])
  assert.equal(state.chatInput, 'draft-B')
  assert.equal(state.replyingTo.id, 'm-2')
})
