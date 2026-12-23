import assert from 'node:assert/strict'
import test from 'node:test'
import { createRenderer, h } from 'vue'
import { useOnlineCount } from './useOnlineCount.js'

const renderer = createRenderer({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null,
})
const message = n => ({ id: `m-${n}`, content: String(n), createdAt: new Date(1700000000000 + n * 1000).toISOString() })

const mountChat = (t, options = {}) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  t.mock.method(console, 'log', () => {})
  const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const savedSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')
  t.after(() => {
    savedStorage ? Object.defineProperty(globalThis, 'localStorage', savedStorage) : delete globalThis.localStorage
    savedSocket ? Object.defineProperty(globalThis, 'WebSocket', savedSocket) : delete globalThis.WebSocket
  })
  const store = new Map()
  globalThis.localStorage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) }
  class FakeSocket {
    static OPEN = 1
    readyState = 1
    sent = []
    constructor() { FakeSocket.instance = this }
    send(payload) { this.sent.push(JSON.parse(payload)) }
    close() { this.onclose?.() }
    receive(payload) { this.onmessage({ data: JSON.stringify(payload) }) }
  }
  globalThis.WebSocket = FakeSocket
  let chat
  const app = renderer.createApp({ setup() { chat = useOnlineCount('wss://chat.test', options); return () => h('div') } })
  app.mount({})
  t.after(() => app.unmount())
  FakeSocket.instance.onopen()
  return { chat, socket: FakeSocket.instance }
}

test('live messages retain only the newest 500 and updates do not duplicate IDs', t => {
  const { chat, socket } = mountChat(t)
  for (let n = 1; n <= 550; n++) socket.receive({ type: 'chat', message: message(n) })
  assert.equal(chat.messages.value.length, 500)
  assert.equal(chat.messages.value[0].id, 'm-51')
  assert.equal(chat.messages.value.at(-1).id, 'm-550')
  socket.receive({ type: 'chat', message: { ...message(550), content: 'updated' } })
  assert.equal(chat.messages.value.length, 500)
  assert.equal(chat.messages.value.at(-1).content, 'updated')
})

test('history pagination advances its cursor and stops at the retention cap', t => {
  const { chat, socket } = mountChat(t)
  socket.receive({ type: 'history', messages: Array.from({ length: 50 }, (_, i) => message(551 + i)), hasMore: true })
  assert.equal(chat.loadMoreMessages(), true)
  assert.equal(chat.loadMoreMessages(), false)
  assert.equal(socket.sent.at(-1).before, Date.parse(message(551).createdAt))
  socket.receive({ type: 'history_chunk', messages: Array.from({ length: 50 }, (_, i) => message(501 + i)), hasMore: true })
  assert.equal(chat.loadMoreMessages(), true)
  assert.equal(socket.sent.at(-1).before, Date.parse(message(501).createdAt))
  socket.receive({ type: 'history_chunk', messages: Array.from({ length: 501 }, (_, i) => message(i)), hasMore: true })
  assert.equal(chat.messages.value.length, 500)
  assert.equal(chat.messages.value[0].id, 'm-101')
  assert.equal(chat.hasMoreHistory.value, false)
  assert.equal(chat.isLoadingHistory.value, false)
  assert.equal(chat.loadMoreMessages(), false)
  socket.receive({ type: 'history', messages: [message(600)], hasMore: true })
  assert.equal(chat.hasMoreHistory.value, false)
})

test('outbox-owned send error populates failedDrafts without duplicating into chatError and supports retryFailed', t => {
  const { chat, socket } = mountChat(t, { userId: 'u-1', username: 'Miku', token: 'tok' })
  socket.receive({ type: 'auth', ok: true, caps: ['client_id_v1', 'chat_ack_v1'] })
  assert.equal(chat.sendChatMessage('hello'), true)
  const sentChat = socket.sent.find(item => item.type === 'chat')
  socket.receive({ type: 'error', clientId: sentChat.clientId, code: 'invalid_content', message: '消息内容过长' })
  assert.equal(chat.failedDrafts.value.length, 1)
  assert.equal(chat.chatError.value, '')
  assert.equal(chat.retryFailed(sentChat.clientId), true)
  assert.equal(chat.failedDrafts.value.length, 0)
  assert.equal(socket.sent.at(-1).clientId, sentChat.clientId)

  socket.receive({ type: 'error', code: 'server_misconfigured', message: '聊天数据库未配置' })
  assert.equal(chat.chatError.value.includes('数据库'), false)
  assert.equal(chat.chatError.value, '连接异常')
})
