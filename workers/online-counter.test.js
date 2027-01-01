import assert from 'node:assert/strict'
import test from 'node:test'

import worker, { OnlineCounter, getUserStats } from './online-counter.js'

const NOW = 1700000000000
const PERSISTENCE_ERROR = {
  type: 'error',
  code: 'persistence_failed',
  message: '消息保存失败，请稍后重试',
}
const RATE_LIMIT_ERROR = {
  type: 'error',
  code: 'rate_limited',
  message: '发送太频繁了',
}

function createSocket(onSend, overrides = {}) {
  const nowSeconds = Math.floor(Date.now() / 1000)
  let attachment = {
    userId: 'user-1',
    username: '测试用户',
    authenticated: true,
    tokenIat: nowSeconds,
    tokenExp: nowSeconds + 3600,
    lastMessageAt: 0,
    lastHistoryLoadAt: 0,
    ...overrides,
  }
  const sent = []

  return {
    sent,
    deserializeAttachment: () => attachment,
    serializeAttachment: value => {
      attachment = value
    },
    send: value => {
      const payload = JSON.parse(value)
      sent.push(payload)
      onSend?.(payload)
    },
  }
}

function createDb(runBatch = async () => [], existingIds = new Set(), { lookupError = false } = {}) {
  const batches = []

  return {
    batches,
    prepare: sql => ({
      bind: (...args) => ({
        sql,
        args,
        first: async () => {
          if (lookupError) throw new Error('D1 lookup failed')
          return existingIds.has(args[0]) ? { id: args[0] } : null
        },
      }),
    }),
    batch: async statements => {
      batches.push(statements)
      return runBatch(statements)
    },
  }
}

function setup({ db, onSend, senderMeta, validFrom = 0, authStateError = false, env = {} } = {}) {
  const sender = createSocket(payload => onSend?.('sender', payload), senderMeta)
  const peer = createSocket(payload => onSend?.('peer', payload))
  globalThis.fetch = async () => {
    if (authStateError) throw new Error('Supabase unavailable')
    return new Response(JSON.stringify(validFrom ? [{ valid_from_iat: validFrom }] : []), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const counter = new OnlineCounter(
    { getWebSockets: () => [sender, peer] },
    {
      STUDY_JWT_SECRET: 'test-secret',
      CHAT_DB: db,
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      ...env,
    },
  )

  return { counter, sender, peer }
}

function assertPersistenceFailure(sender, peer) {
  assert.deepEqual(peer.sent, [])
  assert.deepEqual(sender.sent, [PERSISTENCE_ERROR])
  assert.equal(sender.deserializeAttachment().lastMessageAt, 0)
}

test('missing CHAT_DB reports a persistence error without broadcasting', async () => {
  const { counter, sender, peer } = setup()

  await counter.handleChatMessage(sender, { content: '不能丢失的消息' })

  assertPersistenceFailure(sender, peer)
})

test('D1 batch rejection reports a persistence error without broadcasting', async t => {
  t.mock.method(console, 'error', () => {})
  const db = createDb(async () => {
    throw new Error('D1 unavailable')
  })
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { content: '不能丢失的消息' })

  assert.equal(db.batches.length, 1)
  assertPersistenceFailure(sender, peer)
})

test('a chat broadcast follows successful D1 persistence', async t => {
    t.mock.method(Date, 'now', () => NOW)
  const events = []
  const db = createDb(async () => {
    events.push('batch')
    return []
  })
  const { counter, sender, peer } = setup({
    db,
    onSend: (recipient, payload) => events.push(`${recipient}:${payload.type}`),
  })

  await counter.handleChatMessage(sender, { content: '已保存的消息' })

  assert.deepEqual(events, ['batch', 'sender:chat', 'peer:chat'])
  assert.equal(db.batches.length, 1)
  assert.equal(db.batches[0].length, 2)
  assert.equal(db.batches[0][1].args[4], '已保存的消息')
  assert.equal(db.batches[0][1].args[5], NOW)
  assert.equal(sender.deserializeAttachment().lastMessageAt, NOW)
  assert.equal(peer.sent[0].type, 'chat')
})

test('a second message is rate limited while its D1 save is in flight', async () => {
  let finishFirstBatch
  const firstBatch = new Promise(resolve => {
    finishFirstBatch = resolve
  })
  const db = createDb(async () => db.batches.length === 1 ? firstBatch : [])
  const { counter, sender, peer } = setup({ db })

  const firstMessage = counter.handleChatMessage(sender, { content: '第一条消息' })
  await counter.handleChatMessage(sender, { content: '在途的第二条消息' })

  const batchesWhilePending = db.batches.length
  const senderMessagesWhilePending = [...sender.sent]
  const peerMessagesWhilePending = [...peer.sent]
  finishFirstBatch([])
  await firstMessage

  assert.equal(batchesWhilePending, 1)
  assert.deepEqual(senderMessagesWhilePending, [RATE_LIMIT_ERROR])
  assert.deepEqual(peerMessagesWhilePending, [])
  assert.equal(sender.sent.filter(payload => payload.type === 'chat').length, 1)
  assert.equal(peer.sent.filter(payload => payload.type === 'chat').length, 1)
})

test('a failed D1 save can be retried immediately', async t => {
  t.mock.method(console, 'error', () => {})
  let attempts = 0
  const db = createDb(async () => {
    attempts += 1
    if (attempts === 1) throw new Error('D1 unavailable')
    return []
  })
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { content: '第一次发送' })
  await counter.handleChatMessage(sender, { content: '立即重试' })

  assert.equal(db.batches.length, 2)
  assert.deepEqual(sender.sent.map(payload => payload.type), ['error', 'chat'])
  assert.equal(peer.sent.length, 1)
  assert.equal(peer.sent[0].message.content, '立即重试')
})

test('a client id becomes the message id and is confirmed with an ack', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const events = []
  const db = createDb(async () => {
    events.push('batch')
    return []
  })
  const { counter, sender, peer } = setup({
    db,
    onSend: (recipient, payload) => events.push(`${recipient}:${payload.type}`),
  })

  await counter.handleChatMessage(sender, { clientId: 'client-1234-abcd', content: '带确认的消息' })

  assert.deepEqual(events, ['batch', 'sender:chat', 'peer:chat', 'sender:chat_ack'])
  assert.equal(db.batches[0][1].args[0], 'client-1234-abcd')
  assert.equal(peer.sent[0].message.clientId, 'client-1234-abcd')
  assert.deepEqual(sender.sent[sender.sent.length - 1], {
    type: 'chat_ack',
    clientId: 'client-1234-abcd',
    id: 'client-1234-abcd',
  })
})

test('a resent client id is acknowledged without a second write', async () => {
  const db = createDb(async () => [], new Set(['client-1234-abcd']))
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { clientId: 'client-1234-abcd', content: '重复提交' })

  assert.equal(db.batches.length, 0)
  assert.deepEqual(peer.sent, [])
  assert.deepEqual(sender.sent, [
    { type: 'chat_ack', clientId: 'client-1234-abcd', id: 'client-1234-abcd' },
  ])
})

test('a rejected message names the client id so the sender can retry it', async () => {
  const { counter, sender, peer } = setup()

  await counter.handleChatMessage(sender, { clientId: 'client-1234-abcd', content: '不能丢失的消息' })

  assert.deepEqual(peer.sent, [])
  assert.deepEqual(sender.sent, [
    {
      type: 'error',
      code: 'persistence_failed',
      message: '消息保存失败，请稍后重试',
      clientId: 'client-1234-abcd',
    },
  ])
})

test('an expired session cannot send messages', async () => {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const { counter, sender, peer } = setup({
    senderMeta: { tokenIat: nowSeconds - 100, tokenExp: nowSeconds - 1 },
  })

  await counter.handleChatMessage(sender, { content: '过期会话' })

  assert.equal(peer.sent.some(payload => payload.type === 'chat'), false)
  assert.equal(sender.sent.find(payload => payload.type === 'error')?.code, 'unauthorized')
})

test('a session revoked on another device cannot send messages', async () => {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const { counter, sender, peer } = setup({
    senderMeta: { tokenIat: nowSeconds - 100, tokenExp: nowSeconds + 3600 },
    validFrom: nowSeconds - 99,
  })

  await counter.handleChatMessage(sender, { content: '已撤销会话' })

  assert.equal(peer.sent.some(payload => payload.type === 'chat'), false)
  assert.equal(sender.sent.find(payload => payload.type === 'error')?.code, 'unauthorized')
})

test('a failed revocation lookup rejects the message', async t => {
  t.mock.method(console, 'error', () => {})
  const { counter, sender, peer } = setup({ authStateError: true })

  await counter.handleChatMessage(sender, { content: '无法确认撤销状态' })

  assert.equal(peer.sent.some(payload => payload.type === 'chat'), false)
  assert.equal(sender.sent.find(payload => payload.type === 'error')?.code, 'unauthorized')
})

test('a failed dedupe lookup rejects the message instead of writing again', async t => {
  t.mock.method(console, 'error', () => {})
  const db = createDb(async () => [], new Set(), { lookupError: true })
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { clientId: 'client-1234-abcd', content: '查不到去重状态' })

  assert.equal(db.batches.length, 0)
  assert.deepEqual(peer.sent, [])
  assert.deepEqual(sender.sent, [
    {
      type: 'error',
      code: 'persistence_failed',
      message: '消息保存失败，请稍后重试',
      clientId: 'client-1234-abcd',
    },
  ])
})

test('a primary key collision acknowledges without a second broadcast', async t => {
  t.mock.method(Date, 'now', () => NOW)
  // 两个请求并发时，查重都还没看到对方写入，插入阶段由主键挡住
  const db = createDb(async () => [
    { meta: { changes: 1 } },
    { meta: { changes: 0 } },
  ])
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { clientId: 'client-1234-abcd', content: '并发重发' })

  assert.deepEqual(peer.sent, [])
  assert.deepEqual(sender.sent, [
    { type: 'chat_ack', clientId: 'client-1234-abcd', id: 'client-1234-abcd' },
  ])
  assert.equal(sender.deserializeAttachment().lastMessageAt, NOW)
})

test('未配置 Supabase 时不阻断发言', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const db = createDb(async () => [])
  const { counter, sender, peer } = setup({
    db,
    env: { SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' },
  })

  await counter.handleChatMessage(sender, { content: '吊销功能未启用时仍可发言' })

  assert.equal(peer.sent.filter(payload => payload.type === 'chat').length, 1)
})

test('服务端不再按贴纸清单拦截，新增贴纸无需重新部署', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const db = createDb(async () => [])
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { content: '[sticker:21]' })

  assert.equal(peer.sent.filter(payload => payload.type === 'chat').length, 1)
  assert.equal(peer.sent[0].message.content, '[sticker:21]')
})

function createStatsDb({ summary, topSticker, activeDays, queries = [] }) {
  return {
    prepare: sql => ({
      bind: (...args) => ({
        first: async () => {
          queries.push({ sql, args })
          if (sql.includes('GROUP BY content')) return topSticker ?? null
          if (sql.includes('COUNT(DISTINCT')) return activeDays ?? null
          return summary ?? null
        },
      }),
    }),
  }
}

test('未登录或缺少 D1 时用户统计返回空', async () => {
  assert.equal(await getUserStats(undefined, 'user-1'), null)
  assert.equal(await getUserStats(createStatsDb({}), ''), null)
})

test('用户统计按本人聚合，并给出最常用贴纸与首个发言时间', async () => {
  const queries = []
  const db = createStatsDb({
    summary: { total: 120, first_at: NOW, stickers: 40 },
    topSticker: { content: '[sticker:15]', uses: 18 },
    activeDays: { days: 9 },
    queries,
  })
  const stats = await getUserStats(db, 'user-1')

  assert.deepEqual(stats, {
    messages: 120,
    stickers: 40,
    topSticker: '[sticker:15]',
    firstMessageAt: new Date(NOW).toISOString(),
    daysTogether: 9,
  })
  assert.equal(queries.length, 3)
  for (const query of queries) assert.deepEqual(query.args, ['global', 'user-1'])
})

test('本人没有发言时返回全零而不是 null', async () => {
  const db = createStatsDb({ summary: null })

  assert.deepEqual(await getUserStats(db, 'user-1'), {
    messages: 0,
    stickers: 0,
    topSticker: null,
    firstMessageAt: '',
    daysTogether: 0,
  })
})

test('D1 查询失败时用户统计返回 null 而不是抛错', async t => {
  t.mock.method(console, 'error', () => {})
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => {
          throw new Error('D1 unavailable')
        },
      }),
    }),
  }
  assert.equal(await getUserStats(db, 'user-1'), null)
})

import { createHmac } from 'node:crypto'

const ALLOWED_ORIGIN = 'https://study.mikumod.com'

const base64Url = (buffer) => Buffer.from(buffer).toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function signTestToken({ sub, username }) {
  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64Url(JSON.stringify({
    sub, username, iss: 'mikumod', aud: 'study', iat: now, exp: now + 3600,
  }))
  const signature = base64Url(createHmac('sha256', 'test-secret').update(`${header}.${payload}`).digest())
  return `${header}.${payload}.${signature}`
}

async function callStats(request, env) {
  return worker.fetch(request, env)
}

test('统计接口拒绝非白名单来源', async () => {
  const response = await callStats(
    new Request('https://online.example.com/me/stats', { headers: { Origin: 'https://evil.example' } }),
    { CHAT_DB: createStatsDb({ summary: null }) }
  )

  assert.equal(response.status, 403)
})

test('统计接口缺少令牌时返回未授权，不读取 D1', async () => {
  const queries = []
  const response = await callStats(
    new Request('https://online.example.com/me/stats', { headers: { Origin: ALLOWED_ORIGIN } }),
    { CHAT_DB: createStatsDb({ summary: null, queries }), STUDY_JWT_SECRET: 'test-secret' }
  )

  assert.equal(response.status, 401)
  assert.equal(queries.length, 0)
})

test('统计接口在 D1 不可用时回报不可用，而不是返回零值', async t => {
  t.mock.method(console, 'error', () => {})
  const token = signTestToken({ sub: 'user-1', username: 'tester' })
  const response = await callStats(
    new Request('https://online.example.com/me/stats', {
      headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    { STUDY_JWT_SECRET: 'test-secret' }
  )

  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: '统计暂不可用' })
})

test('统计接口带上合法令牌时返回本人聚合结果', async () => {
  const token = signTestToken({ sub: 'user-1', username: 'tester' })
  const db = createStatsDb({
    summary: { total: 12, first_at: NOW, stickers: 3 },
    topSticker: { content: '[sticker:15]', uses: 2 },
    activeDays: { days: 4 },
  })
  const response = await callStats(
    new Request('https://online.example.com/me/stats', {
      headers: { Origin: ALLOWED_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    { STUDY_JWT_SECRET: 'test-secret', CHAT_DB: db }
  )

  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN)
  assert.deepEqual(await response.json(), {
    messages: 12,
    stickers: 3,
    topSticker: '[sticker:15]',
    firstMessageAt: new Date(NOW).toISOString(),
    daysTogether: 4,
  })
})

test('共享地名表覆盖的国家可以通过位置校验', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const db = createDb()
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { content: '来自白俄罗斯', location: '白俄罗斯' })

  assert.equal(peer.sent[0].message.location, '白俄罗斯')
})

test('表外的位置文本会被替换', async t => {
  t.mock.method(Date, 'now', () => NOW)
  const db = createDb()
  const { counter, sender, peer } = setup({ db })

  await counter.handleChatMessage(sender, { content: '随便写的位置', location: '随便写的位置' })

  assert.equal(peer.sent[0].message.location, '黑客-艾鲁迪克')
})

test('导入路由转发与在线计数及 D1 状态完全隔离，且主模块不再导出解析函数', async () => {
  const exportsObj = await import('./online-counter.js')
  assert.equal('parseSpotifyEmbed' in exportsObj, false)
  assert.equal('pickBestMatch' in exportsObj, false)

  let doTouched = false
  let dbTouched = false
  const env = {
    ONLINE_COUNTER: {
      idFromName() { doTouched = true },
      get() { doTouched = true },
    },
    CHAT_DB: {
      prepare() { dbTouched = true },
    },
  }

  const res = await worker.fetch(
    new Request('https://online.example.com/import/spotify?id=invalid', {
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    env
  )

  assert.equal(res.status, 400)
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ALLOWED_ORIGIN)
  assert.equal(doTouched, false)
  assert.equal(dbTouched, false)
})
