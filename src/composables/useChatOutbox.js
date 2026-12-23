import { computed, ref } from 'vue'

const INTERNAL_TERMS_RE = /接口|字段|缓存|同步|数据库|权限策略/
export const sanitizeChatErrorText = (code, message, fallback = '发送失败') => {
  if (code === 'unauthorized') return '请重新登录后发送'
  if (code === 'persistence_failed' || code === 'server_misconfigured') return fallback
  if (message && !INTERNAL_TERMS_RE.test(message)) return message
  return fallback
}

const STORAGE_KEY = 'chat_outbox_v1'
const ACK_TIMEOUT_MS = 10000
const MAX_ATTEMPTS = 3
const SEND_PACE_MS = 1600
const RETRY_DELAY_MS = 2000
const AUTO_RESEND_WINDOW_MS = 24 * 60 * 60 * 1000

const createClientId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

const loadEntries = () => {
  let stored
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
  } catch {
    return []
  }
  if (!Array.isArray(stored)) return []
  return stored
    .filter(item => item && typeof item.clientId === 'string' && typeof item.content === 'string')
    .map(item => ({
      clientId: item.clientId,
      userId: String(item.userId || ''),
      content: String(item.content || ''),
      location: String(item.location || ''),
      createdAt: Number(item.createdAt) || Date.now(),
      attempts: Number(item.attempts) || 0,
      failed: !!item.failed,
      error: String(item.error || ''),
    }))
}

export function useChatOutbox({ currentUserId, canSend, canRetry = () => true, send }) {
  const stored = loadEntries()
  const entries = ref(stored.filter(item => !item.failed))
  const failedEntries = ref(stored.filter(item => item.failed))
  const failedDrafts = computed(() => failedEntries.value.filter(item => item.userId === currentUserId()))
  const inFlightId = ref('')

  let ackTimer = null
  let flushTimer = null

  const persist = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...entries.value, ...failedEntries.value]))
    } catch {
    }
  }

  const findEntry = clientId => entries.value.find(item => item.clientId === clientId)

  const clearAckTimer = () => {
    if (ackTimer) {
      clearTimeout(ackTimer)
      ackTimer = null
    }
  }

  const scheduleFlush = (delay = 0) => {
    if (flushTimer) clearTimeout(flushTimer)
    flushTimer = setTimeout(() => {
      flushTimer = null
      flush()
    }, delay)
  }

  const failEntry = (entry, message) => {
    entries.value = entries.value.filter(item => item.clientId !== entry.clientId)
    failedEntries.value = [...failedEntries.value, { ...entry, failed: true, error: message }]
    persist()
    scheduleFlush(SEND_PACE_MS)
  }

  const dismissFailed = (clientId) => {
    failedEntries.value = failedEntries.value.filter(item => item.clientId !== clientId || item.userId !== currentUserId())
    persist()
  }

  const retryFailed = (clientId) => {
    if (!clientId || !canSend()) return false
    const userId = currentUserId()
    const draft = failedEntries.value.find(item => item.clientId === clientId && item.userId === userId)
    if (!draft) return false
    failedEntries.value = failedEntries.value.filter(item => !(item.clientId === clientId && item.userId === userId))
    entries.value = [...entries.value, {
      clientId: draft.clientId,
      userId: draft.userId,
      content: draft.content,
      location: draft.location,
      createdAt: Date.now(),
      attempts: 0,
    }]
    persist()
    flush()
    return true
  }

  const pendingMessages = computed(() => {
    const userId = currentUserId()
    return entries.value
      .filter(item => item.userId === userId)
      .map(item => ({
        clientId: item.clientId,
        content: item.content,
        location: item.location,
        createdAt: item.createdAt,
        status: item.clientId === inFlightId.value ? 'sending' : 'pending',
      }))
  })

  function flush() {
    if (inFlightId.value || !canSend()) return
    const userId = currentUserId()
    if (!userId) return
    const entry = entries.value.find(item => item.userId === userId)
    if (!entry) return

    inFlightId.value = entry.clientId
    entry.attempts += 1
    persist()

    const sent = send({
      type: 'chat',
      clientId: entry.clientId,
      content: entry.content,
      location: entry.location,
    })
    if (!sent) {
      inFlightId.value = ''
      return
    }

    // 服务端不会回 ack 时就不能重发：没有去重的重发等于复制消息
    if (!canRetry()) {
      entries.value = entries.value.filter(item => item.clientId !== entry.clientId)
      inFlightId.value = ''
      persist()
      scheduleFlush(SEND_PACE_MS)
      return
    }

    clearAckTimer()
    ackTimer = setTimeout(() => {
      ackTimer = null
      if (inFlightId.value !== entry.clientId) return
      inFlightId.value = ''
      if (!canSend()) return
      if (entry.attempts >= MAX_ATTEMPTS) failEntry(entry, '发送超时')
      else flush()
    }, ACK_TIMEOUT_MS)
  }

  const confirm = (clientId) => {
    if (!clientId) return null
    const entry = findEntry(clientId) || failedEntries.value.find(item => item.clientId === clientId)
    if (!entry) return null
    if (inFlightId.value === clientId) {
      clearAckTimer()
      inFlightId.value = ''
    }
    entries.value = entries.value.filter(item => item.clientId !== clientId)
    failedEntries.value = failedEntries.value.filter(item => item.clientId !== clientId)
    persist()
    scheduleFlush(SEND_PACE_MS)
    return entry
  }

  const handleSendError = (clientId, code, message) => {
    if (!clientId) return false
    const entry = findEntry(clientId)
    if (!entry) return false

    if (inFlightId.value === clientId) {
      clearAckTimer()
      inFlightId.value = ''
    }

    if (code === 'rate_limited') {
      scheduleFlush(SEND_PACE_MS)
      return true
    }

    if (code === 'unauthorized') {
      failEntry(entry, sanitizeChatErrorText(code, message))
      return true
    }

    const retryable = code === 'persistence_failed' || code === 'server_misconfigured'
    if (retryable && entry.attempts < MAX_ATTEMPTS) {
      scheduleFlush(RETRY_DELAY_MS)
      return true
    }

    failEntry(entry, sanitizeChatErrorText(code, message))
    return true
  }

  const enqueue = (content, location = '') => {
    const text = String(content || '').trim()
    const userId = currentUserId()
    if (!text || !userId) return false

    entries.value = [...entries.value, {
      clientId: createClientId(),
      userId,
      content: text,
      location: String(location || ''),
      createdAt: Date.now(),
      attempts: 0,
    }]
    persist()
    flush()
    return true
  }

  const handleReady = () => {
    const now = Date.now()
    const stale = entries.value.filter(item => now - item.createdAt > AUTO_RESEND_WINDOW_MS)
    for (const entry of stale) failEntry(entry, '超过 24 小时未发送')
    flush()
  }

  const handleDisconnect = () => {
    clearAckTimer()
    inFlightId.value = ''
  }

  return {
    pendingMessages,
    failedDrafts,
    enqueue,
    confirm,
    dismissFailed,
    retryFailed,
    handleSendError,
    handleReady,
    handleDisconnect,
  }
}
