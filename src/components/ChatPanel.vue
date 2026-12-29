<template>
  <div class="chat-container">
    <button
      v-if="showPopout"
      type="button"
      class="chat-popout-floating-btn"
      :title="popoutActive ? '已在独立窗口显示（点此收回）' : '独立窗口显示'"
      :aria-label="popoutActive ? '收回聊天窗口' : '独立窗口显示'"
      @click="$emit('popout')"
    >
      <svg v-if="!popoutActive" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M15 3h6v6"></path>
        <path d="M10 14 21 3"></path>
        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
      </svg>
      <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
        <polyline points="16 17 21 12 16 7"></polyline>
        <line x1="21" y1="12" x2="9" y2="12"></line>
      </svg>
    </button>
    <div class="chat-messages-wrapper">
      <div ref="chatMessagesRef" class="chat-messages" @scroll.passive="handleScroll">
        <div v-if="hasMore" class="chat-history-status">
          <button
            v-if="!isLoadingMore"
            type="button"
            class="chat-load-more-btn"
            @click="triggerLoadMore"
          >加载更早的消息</button>
          <span v-else class="chat-history-loading">
            <span class="chat-history-spinner" aria-hidden="true"></span>
            正在加载历史消息...
          </span>
        </div>
        <div v-else-if="messages.length > 0" class="chat-history-status chat-history-end">已经到顶啦</div>
        <div v-if="messages.length === 0 && pendingMessages.length === 0" class="chat-empty">暂无消息，开始第一句聊天吧</div>
        <div
          v-for="group in groupedMessages"
          :key="group.key"
          class="chat-message-group"
          :class="{ own: group.messages[0].userId && group.messages[0].userId === currentUserId }"
        >
          <div
            class="chat-avatar"
            :class="{ 'has-image': hasAvatarImage(group.messages[0]) }"
            :style="hasAvatarImage(group.messages[0]) ? null : { background: getAvatarColor(getAvatarSeed(group.messages[0])) }"
            :aria-label="resolveUsername(group.messages[0]) || '游客'"
          >
            <img
              v-if="hasAvatarImage(group.messages[0])"
              :src="getAvatarUrl(group.messages[0])"
              :alt="resolveUsername(group.messages[0]) || '游客'"
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              @error="onAvatarLoadError(getAvatarFailureKey(group.messages[0]))"
            />
            <span v-else>{{ getAvatarInitial(group.messages[0]) }}</span>
          </div>
          <div class="chat-message-bubble">
            <div class="chat-message-meta">
              <span class="chat-message-name">{{ resolveUsername(group.messages[0]) || '游客' }}</span>
              <span v-if="getGroupLocation(group.messages)" class="chat-message-location">{{ getGroupLocation(group.messages) }}</span>
              <span class="chat-message-time-date">{{ formatChatTime(group.messages[0].createdAt).datePart }}</span>
              <span class="chat-message-time-hm">{{ formatChatTime(group.messages[0].createdAt).timePart }}</span>
              <span v-if="group.messages[group.messages.length - 1].pending" class="chat-pending-status">发送中</span>
            </div>
            <div
              v-for="message in group.messages"
              :key="message.id"
              :data-mid="message.id"
              class="chat-message-item"
              :class="{
                'chat-pending': message.pending,
                'chat-message-highlight': highlightedMessageId === message.id,
              }"
            >
              <div class="chat-message-actions">
                <button
                  v-if="!message.pending"
                  type="button"
                  class="chat-reply-btn"
                  title="回复"
                  :aria-label="`回复 ${resolveUsername(message) || '游客'}`"
                  @click="startReply(message)"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="9 14 4 9 9 4"></polyline>
                    <path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>
                  </svg>
                </button>
              </div>
              <div
                v-if="message.replyToId"
                class="chat-reply-quote"
                :class="getQuoteTypeClass(message.replyTarget)"
                role="button"
                tabindex="0"
                :aria-label="getQuoteAriaLabel(message.replyToId)"
                @click.stop="jumpToQuotedMessage(message.replyToId)"
                @keydown.enter.stop="jumpToQuotedMessage(message.replyToId)"
              >
                <template v-if="message.replyTarget">
                  <span class="chat-reply-quote-name">{{ resolveUsername(message.replyTarget) || '游客' }}</span>
                  <span v-if="getMessageStickerId(message.replyTarget) !== null" class="chat-quote-sticker">
                    <img
                      :src="getStickerUrl(getMessageStickerId(message.replyTarget))"
                      :alt="`引用表情包 ${getMessageStickerId(message.replyTarget)}`"
                      loading="lazy"
                      decoding="async"
                    />
                  </span>
                  <span v-else-if="getMessageMusicShare(message.replyTarget)" class="chat-quote-music">
                    <img
                      v-if="getMessageMusicShare(message.replyTarget).cover"
                      :src="getMusicCover(getMessageMusicShare(message.replyTarget))"
                      :alt="getMessageMusicShare(message.replyTarget).name"
                      class="chat-quote-music-cover"
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      @error="onMusicCoverError($event)"
                    />
                    <span v-else class="chat-quote-music-cover chat-quote-music-cover-fallback" aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M9 18V5l12-2v13"></path>
                        <circle cx="6" cy="18" r="3"></circle>
                        <circle cx="18" cy="16" r="3"></circle>
                      </svg>
                    </span>
                    <span class="chat-quote-music-info">
                      <span class="chat-quote-music-name">{{ getMessageMusicShare(message.replyTarget).name || '未知歌曲' }}</span>
                      <span class="chat-quote-music-playlist">{{ getMessageMusicShare(message.replyTarget).playlistName || '' }}</span>
                    </span>
                  </span>
                  <span v-else-if="getMessageCountdownShare(message.replyTarget)" class="chat-quote-countdown">
                    <svg class="chat-quote-countdown-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <circle cx="12" cy="13" r="8"></circle>
                      <path d="M12 9v4l2.5 2.5"></path>
                      <path d="M9 2h6"></path>
                    </svg>
                    <span class="chat-quote-countdown-info">
                      <span class="chat-quote-countdown-title">{{ getMessageCountdownShare(message.replyTarget).title }}</span>
                      <span class="chat-quote-countdown-meta">{{ getCountdownText(getMessageContent(message.replyTarget)) }}</span>
                    </span>
                  </span>
                  <span v-else class="chat-reply-quote-text">{{ getReplySummary(message.replyTarget.content) }}</span>
                </template>
                <template v-else>
                  <span class="chat-reply-quote-name">引用</span>
                  <span class="chat-reply-quote-text chat-reply-quote-missing-text">原消息未加载</span>
                  <span class="chat-reply-quote-missing-hint">点击查找</span>
                </template>
              </div>
              <img
                v-if="renderStickerId(message.content) !== null"
                :src="getStickerUrl(renderStickerId(message.content))"
                :alt="`表情包 ${renderStickerId(message.content)}`"
                class="chat-sticker chat-sticker-message"
                loading="lazy"
                decoding="async"
              />
              <div
                v-else-if="renderMusicShare(message.content)"
                class="chat-music-card"
                :class="{ 'chat-music-card-own': message.userId && message.userId === currentUserId }"
                role="button"
                tabindex="0"
                :aria-label="`播放分享的歌曲：${renderMusicShare(message.content).name}`"
                @click="onMusicShareClick(renderMusicShare(message.content))"
                @keydown.enter="onMusicShareClick(renderMusicShare(message.content))"
              >
                <img
                  v-if="renderMusicShare(message.content).cover"
                  :src="getMusicCover(renderMusicShare(message.content))"
                  :alt="renderMusicShare(message.content).name"
                  class="chat-music-cover"
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  @error="onMusicCoverError($event)"
                />
                <div v-else class="chat-music-cover chat-music-cover-fallback" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M9 18V5l12-2v13"></path>
                    <circle cx="6" cy="18" r="3"></circle>
                    <circle cx="18" cy="16" r="3"></circle>
                  </svg>
                </div>
                <div class="chat-music-info">
                  <div class="chat-music-name" :title="renderMusicShare(message.content).name">{{ renderMusicShare(message.content).name || '未知歌曲' }}</div>
                  <div class="chat-music-playlist" :title="renderMusicShare(message.content).playlistName">{{ renderMusicShare(message.content).playlistName || '' }}</div>
                </div>
              </div>
              <div v-else-if="renderCountdownShare(message.content)" class="chat-countdown-card">
                <svg class="chat-countdown-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="12" cy="13" r="8"></circle>
                  <path d="M12 9v4l2.5 2.5"></path>
                  <path d="M9 2h6"></path>
                </svg>
                <div class="chat-countdown-info">
                  <div class="chat-countdown-title" :title="renderCountdownShare(message.content).title">{{ renderCountdownShare(message.content).title }}</div>
                  <div class="chat-countdown-meta">{{ getCountdownText(message.content) }}</div>
                </div>
              </div>
              <template v-else>{{ message.content }}</template>
            </div>
          </div>
        </div>
      </div>
      <transition name="chat-jump-fade">
        <button
          v-if="showJumpToBottom"
          type="button"
          class="chat-jump-to-bottom"
          @click="jumpToBottom"
          :aria-label="unreadCount > 0 ? `${unreadBadgeText} 条新消息` : '回到最新消息'"
        >
          <svg v-if="!unreadCount" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
          <span v-else class="chat-jump-badge">{{ unreadBadgeText }}</span>
        </button>
      </transition>
    </div>
    <div v-if="chatError || localFailedError" class="chat-error">{{ chatError || localFailedError }}</div>
    <div v-if="quoteLookupNotice" class="chat-quote-notice" role="status">{{ quoteLookupNotice }}</div>
    <div v-if="replyingTo" class="chat-replying-bar">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="9 14 4 9 9 4"></polyline>
        <path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>
      </svg>
      <div class="chat-replying-content">
        <span class="chat-replying-label">回复 <b>{{ resolveUsername(replyingTo) || '游客' }}</b></span>
        <div class="chat-reply-quote chat-quote-preview" :class="getQuoteTypeClass(replyingTo)">
          <template v-if="getMessageStickerId(replyingTo) !== null">
            <span class="chat-quote-sticker">
              <img
                :src="getStickerUrl(getMessageStickerId(replyingTo))"
                :alt="`引用表情包 ${getMessageStickerId(replyingTo)}`"
                loading="lazy"
                decoding="async"
              />
            </span>
          </template>
          <template v-else-if="getMessageMusicShare(replyingTo)">
            <span class="chat-quote-music">
              <img
                v-if="getMessageMusicShare(replyingTo).cover"
                :src="getMusicCover(getMessageMusicShare(replyingTo))"
                :alt="getMessageMusicShare(replyingTo).name"
                class="chat-quote-music-cover"
                loading="lazy"
                decoding="async"
                referrerpolicy="no-referrer"
                @error="onMusicCoverError($event)"
              />
              <span v-else class="chat-quote-music-cover chat-quote-music-cover-fallback" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M9 18V5l12-2v13"></path>
                  <circle cx="6" cy="18" r="3"></circle>
                  <circle cx="18" cy="16" r="3"></circle>
                </svg>
              </span>
              <span class="chat-quote-music-info">
                <span class="chat-quote-music-name">{{ getMessageMusicShare(replyingTo).name || '未知歌曲' }}</span>
                <span class="chat-quote-music-playlist">{{ getMessageMusicShare(replyingTo).playlistName || '' }}</span>
              </span>
            </span>
          </template>
          <template v-else-if="getMessageCountdownShare(replyingTo)">
            <span class="chat-quote-countdown">
              <svg class="chat-quote-countdown-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="13" r="8"></circle>
                <path d="M12 9v4l2.5 2.5"></path>
                <path d="M9 2h6"></path>
              </svg>
              <span class="chat-quote-countdown-info">
                <span class="chat-quote-countdown-title">{{ getMessageCountdownShare(replyingTo).title }}</span>
                <span class="chat-quote-countdown-meta">{{ getCountdownText(getMessageContent(replyingTo)) }}</span>
              </span>
            </span>
          </template>
          <template v-else>
            <span class="chat-reply-quote-text">{{ getReplySummary(replyingTo.content) }}</span>
          </template>
        </div>
      </div>
      <button
        type="button"
        class="chat-replying-cancel"
        title="取消回复"
        aria-label="取消回复"
        @click="cancelReply"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
    <form class="chat-form" @submit.prevent="submit">
      <div class="chat-input-wrapper">
        <button
          v-if="isLoggedIn"
          type="button"
          class="chat-sticker-toggle"
          :class="{ active: showStickerPanel }"
          :disabled="!isConnected || !isAuthenticated"
          :aria-label="showStickerPanel ? '关闭表情包' : '打开表情包'"
          :title="showStickerPanel ? '关闭表情包' : '发送表情包'"
          @click="toggleStickerPanel"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"></circle>
            <path d="M8 14s1.5 2 4 2 4-2 4-2"></path>
            <line x1="9" y1="9" x2="9.01" y2="9"></line>
            <line x1="15" y1="9" x2="15.01" y2="9"></line>
          </svg>
        </button>
        <input
          ref="chatInputRef"
          v-model="chatInput"
          class="chat-input"
          type="text"
          maxlength="500"
          :placeholder="isLoggedIn ? '输入消息...' : '登录后可以发言'"
          :disabled="!isConnected || !isLoggedIn || !isAuthenticated"
          @input="onChatInput"
        />
        <transition name="sticker-pop">
          <div v-if="showStickerPanel" class="chat-sticker-panel" @click.stop>
            <button
              v-for="id in STICKER_IDS"
              :key="id"
              type="button"
              class="chat-sticker-item"
              :title="`表情包 ${id}`"
              :aria-label="`发送表情包 ${id}`"
              @click="sendSticker(id)"
            >
              <img :src="getStickerUrl(id)" :alt="`表情包 ${id}`" loading="lazy" decoding="async" />
            </button>
          </div>
        </transition>
      </div>
      <button
        class="action-btn chat-send-btn"
        type="submit"
        :disabled="isLoggedIn && (!isAuthenticated || !chatInput.trim())"
      >{{ isLoggedIn ? '发送' : '登录' }}</button>
    </form>
    <div v-if="isLoggedIn && !isAuthenticated" class="chat-login-tip">
      <span>正在验证聊天身份...</span>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { STICKER_IDS, getStickerId, getStickerUrl, buildStickerMessage } from '../data/stickers.js'
import { parseMusicShareMessage, parseCountdownShareMessage, buildPicUrl } from '../data/musicShare.js'
import { getActiveMetingApi } from '../services/meting.js'
import { parseReplyMessage } from '../data/replyMessage.js'
import {
  chatReplyingTo,
  setChatReplyTarget,
  clearChatReplyTarget,
  buildReplyPayload,
} from '../composables/useChatReply.js'
import { getCountdownDays } from '../composables/useCountdown.js'
import { useGeoLocation } from '../composables/useGeoLocation.js'

const { location: geoLocation, detect: detectGeo } = useGeoLocation()

const props = defineProps({
  messages: { type: Array, default: () => [] },
  pendingMessages: { type: Array, default: () => [] },
  failedDrafts: { type: Array, default: () => [] },
  dismissFailed: { type: Function, default: null },
  onlineCount: { type: Number, default: 0 },
  isConnected: { type: Boolean, default: false },
  isAuthenticated: { type: Boolean, default: false },
  isLoggedIn: { type: Boolean, default: false },
  chatError: { type: String, default: '' },
  currentUserId: { type: String, default: '' },
  currentUsername: { type: String, default: '' },
  sendMessage: { type: Function, required: true },
  showPopout: { type: Boolean, default: true },
  popoutActive: { type: Boolean, default: false },
  profiles: { type: Object, default: () => ({}) },
  title: { type: String, default: 'StudyWithMiku' },
  subtitle: { type: String, default: '和正在学习的人打个招呼吧' },
  hasMore: { type: Boolean, default: false },
  isLoadingMore: { type: Boolean, default: false },
  loadMore: { type: Function, default: null },
  onPlaySharedSong: { type: Function, default: null },
})

const emit = defineEmits(['login', 'popout'])

const SCROLL_STORAGE_KEY = 'study_chat_scroll_position'
const SEEN_MESSAGE_KEY = 'study_chat_last_seen_id'
const SCROLL_BOTTOM_THRESHOLD = 4
const SCROLL_SAVE_DEBOUNCE = 300
const CATCHUP_HISTORY_LIMIT = 100
const QUOTE_HIGHLIGHT_DURATION = 1500
const QUOTE_NOTICE_DURATION = 4000

const AVATAR_COLORS = [
  '#f94144', '#f3722c', '#f8961e', '#f9c74f',
  '#90be6d', '#43aa8b', '#4d908e', '#577590',
  '#277da1', '#9d4edd', '#c9184a', '#06aed5',
  '#ef476f', '#118ab2', '#ff6b6b', '#2ec4b6',
]

const chatInput = ref('')
const chatMessagesRef = ref(null)
const isNearBottom = ref(true)
const isReady = ref(false)
const unreadCount = ref(0)
const lastSeenMessageId = ref('')
const lastSeenTimestamp = ref(0)
const localFailedError = ref('')
const avatarLoadFailures = reactive(new Set())
const showStickerPanel = ref(false)
// 引用状态放在共享模块里，PomodoroTimer 分享音乐/倒数日时也能带上引用
const replyingTo = chatReplyingTo
const chatInputRef = ref(null)
const highlightedMessageId = ref('')
const quoteLookupNotice = ref('')
let highlightTimer = null
let highlightToken = 0
let quoteNoticeTimer = null
let quoteLookupTargetId = ''

// 回复文本协议：[reply:消息id]正文，类似 [sticker:N]
const getReplySummary = (content) => {
  const parsed = parseReplyMessage(content)
  const str = (parsed ? parsed.text : String(content || '')).trim()
  if (!str) return '[空消息]'
  if (getStickerId(str) !== null) return '[表情包]'
  const music = parseMusicShareMessage(str)
  if (music) return `[音乐] ${music.name || '未知歌曲'}`
  const countdown = parseCountdownShareMessage(str)
  if (countdown) return `[倒计时] ${countdown.title || countdown.date || ''}`
  return str.length > 40 ? `${str.slice(0, 40)}…` : str
}

const findMessageById = (id) => props.messages.find(m => m.id === id) || null

const getMessageContent = (message) => {
  if (!message) return ''
  const parsed = parseReplyMessage(message.content)
  return parsed ? parsed.text : String(message.content || '')
}

const getMessageStickerId = (message) => renderStickerId(getMessageContent(message))

const getMessageMusicShare = (message) => renderMusicShare(getMessageContent(message))

const getMessageCountdownShare = (message) => renderCountdownShare(getMessageContent(message))

const getQuoteTypeClass = (target) => {
  if (!target) return 'chat-reply-quote-missing'
  if (getMessageStickerId(target) !== null) return 'chat-reply-quote-sticker'
  if (getMessageMusicShare(target)) return 'chat-reply-quote-music'
  if (getMessageCountdownShare(target)) return 'chat-reply-quote-countdown'
  return 'chat-reply-quote-text'
}

const getQuoteAriaLabel = (replyToId) => {
  const target = findMessageById(replyToId)
  if (!target) return '原消息未加载，点击查找原消息'
  return `查看 ${resolveUsername(target) || '游客'} 的原消息`
}

const startReply = (message) => {
  if (!props.isLoggedIn) {
    emit('login')
    return
  }
  setChatReplyTarget(message)
  closeStickerPanel()
  nextTick(() => chatInputRef.value?.focus())
}

const cancelReply = () => {
  clearChatReplyTarget()
}

const renderStickerId = (content) => getStickerId(content)

const renderMusicShare = (content) => parseMusicShareMessage(content)

const renderCountdownShare = (content) => parseCountdownShareMessage(content)

const getCountdownText = (content) => {
  const c = renderCountdownShare(content)
  if (!c) return ''
  const days = getCountdownDays(c.date)
  if (days === null) return c.date
  if (days > 0) return `还有 ${days} 天 · ${c.date}`
  if (days === 0) return `就是今天 · ${c.date}`
  return `已过 ${-days} 天 · ${c.date}`
}

const getMusicCover = (share) => buildPicUrl(getActiveMetingApi(), share.platform, share.cover)

const onMusicShareClick = (share) => {
  if (typeof props.onPlaySharedSong === 'function') {
    props.onPlaySharedSong(share)
  }
}

const onMusicCoverError = (e) => {
  const img = e.target
  if (!img) return
  img.style.visibility = 'hidden'
}

const groupedMessages = computed(() => {
  const list = props.messages
  const groups = []
  let current = null
  const sameUser = (a, b) => {
    if (!a || !b) return false
    const aId = a.userId || a.username || ''
    const bId = b.userId || b.username || ''
    return aId && bId && aId === bId
  }
  const append = (enriched) => {
    if (current && sameUser(current.messages[current.messages.length - 1], enriched)) {
      current.messages.push(enriched)
    } else {
      current = { key: enriched.id, messages: [enriched] }
      groups.push(current)
    }
  }
  const withReplyTarget = (enriched) => {
    if (!enriched?.replyToId) return enriched
    const target = findMessageById(enriched.replyToId)
    return target ? { ...enriched, replyTarget: target } : enriched
  }
  for (const message of list) {
    const parsed = parseReplyMessage(message.content)
    const enriched = parsed
      ? { ...message, content: parsed.text, replyToId: parsed.replyToId }
      : message
    append(withReplyTarget(enriched))
  }
  for (const item of props.pendingMessages) {
    const parsed = parseReplyMessage(item.content)
    append(withReplyTarget({
      id: item.clientId,
      clientId: item.clientId,
      userId: props.currentUserId,
      username: props.currentUsername,
      content: parsed ? parsed.text : item.content,
      replyToId: parsed ? parsed.replyToId : '',
      createdAt: new Date(item.createdAt).toISOString(),
      location: item.location,
      pending: true,
    }))
  }
  return groups
})

const getGroupLocation = (messages) => {
  for (const m of messages) {
    if (m.location) return m.location
  }
  return ''
}

const unreadBadgeText = computed(() => (unreadCount.value > 99 ? '99+' : String(unreadCount.value)))
const showJumpToBottom = computed(() => isReady.value && (unreadCount.value > 0 || !isNearBottom.value))

const formatChatTime = (value) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const y = String(date.getFullYear()).slice(-2)
  const mo = String(date.getMonth() + 1)
  const d = String(date.getDate())
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return { datePart: `${y}.${mo}.${d}`, timePart: `${hh}:${mm}` }
}

const getAvatarSeed = (message) => String(message.userId || message.username || 'guest')

const getAvatarColor = (seed) => {
  const key = String(seed || '')
  if (!key) return AVATAR_COLORS[0]
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash) + key.charCodeAt(i)
    hash |= 0
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]
}

const resolveUsername = (message) => {
  const fromProfile = message.userId ? props.profiles[message.userId]?.username : null
  return (fromProfile || message.username || '').trim()
}

const getAvatarInitial = (message) => {
  const name = resolveUsername(message)
  if (!name) return '游'
  const firstChar = Array.from(name)[0] || ''
  return firstChar.toUpperCase()
}

const getAvatarFailureKey = (message) => {
  return message.userId ? `user:${message.userId}` : ''
}

const getAvatarUrl = (message) => {
  if (!message.userId || avatarLoadFailures.has(`user:${message.userId}`)) return ''
  const profile = props.profiles[message.userId]
  if (profile && typeof profile.avatar_url === 'string' && profile.avatar_url) {
    return profile.avatar_url
  }
  return '/favicon.svg'//如果没有头像，返回Miku做默认头像
}

const hasAvatarImage = (message) => {
  if (!message.userId) return false
  return !avatarLoadFailures.has(`user:${message.userId}`)
}

const onAvatarLoadError = (failureKey) => {
  if (failureKey) avatarLoadFailures.add(failureKey)
}

const isAtBottom = () => {
  const el = chatMessagesRef.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD
}

const getMessageTimestamp = (message) => {
  if (!message?.createdAt) return 0
  const ts = Date.parse(message.createdAt)
  return Number.isFinite(ts) ? ts : 0
}

const readStoredSeen = () => {
  try {
    const raw = localStorage.getItem(SEEN_MESSAGE_KEY)
    if (!raw) return { id: '', ts: 0 }
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.id === 'string') {
        return { id: parsed.id, ts: Number(parsed.ts) || 0 }
      }
    }
    return { id: raw, ts: 0 }
  } catch {
    return { id: '', ts: 0 }
  }
}

const persistSeen = (id, ts) => {
  if (!id) return
  try {
    localStorage.setItem(SEEN_MESSAGE_KEY, JSON.stringify({ id, ts: Number(ts) || 0 }))
  } catch {}
}

const getLastSeenIndex = (msgs) => {
  if (!msgs.length) return -1
  if (lastSeenMessageId.value) {
    const byId = msgs.findIndex(m => m.id === lastSeenMessageId.value)
    if (byId !== -1) return byId
  }
  if (lastSeenTimestamp.value > 0) {
    let low = 0
    let high = msgs.length - 1
    let found = -1
    while (low <= high) {
      const mid = (low + high) >> 1
      if (getMessageTimestamp(msgs[mid]) <= lastSeenTimestamp.value) {
        found = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    return found
  }
  return -1
}

const markMessageSeen = (message) => {
  if (!message?.id) return
  const ts = getMessageTimestamp(message)
  lastSeenMessageId.value = message.id
  if (ts > 0) lastSeenTimestamp.value = Math.max(lastSeenTimestamp.value, ts)
  persistSeen(message.id, lastSeenTimestamp.value)
}

const recomputeUnreadFromLastSeen = () => {
  const msgs = props.messages
  if (!msgs.length) {
    unreadCount.value = 0
    return
  }
  if (!lastSeenMessageId.value && !lastSeenTimestamp.value) {
    unreadCount.value = 0
    return
  }
  const idx = getLastSeenIndex(msgs)
  unreadCount.value = Math.max(0, msgs.length - 1 - idx)
}

const getItemTop = (container, item) => {
  if (!item) return 0
  if (typeof item.offsetTop !== 'number') return 0
  if (!item.offsetParent || item.offsetParent === container) return item.offsetTop
  let top = 0
  let cur = item
  while (cur && cur !== container) {
    top += cur.offsetTop || 0
    cur = cur.offsetParent
  }
  return top
}

const clearQuoteNotice = () => {
  if (quoteNoticeTimer) {
    clearTimeout(quoteNoticeTimer)
    quoteNoticeTimer = null
  }
  quoteLookupNotice.value = ''
}

const showQuoteNotice = (text) => {
  quoteLookupNotice.value = text
  if (quoteNoticeTimer) clearTimeout(quoteNoticeTimer)
  quoteNoticeTimer = setTimeout(() => {
    quoteNoticeTimer = null
    quoteLookupNotice.value = ''
  }, QUOTE_NOTICE_DURATION)
}

const highlightMessage = (id) => {
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  const token = ++highlightToken
  highlightedMessageId.value = ''
  nextTick(() => {
    if (token !== highlightToken) return
    highlightedMessageId.value = id
    highlightTimer = setTimeout(() => {
      highlightTimer = null
      if (highlightedMessageId.value === id) highlightedMessageId.value = ''
    }, QUOTE_HIGHLIGHT_DURATION)
  })
}

const scrollToMessageAndHighlight = async (id) => {
  await nextTick()
  const el = chatMessagesRef.value
  if (!el) return false
  const target = el.querySelector(`[data-mid="${CSS.escape(id)}"]`)
  if (!target) return false
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  } else if (typeof target.offsetTop === 'number') {
    const targetTop = getItemTop(el, target)
    const targetHeight = typeof target.offsetHeight === 'number' ? target.offsetHeight : 0
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    el.scrollTop = Math.max(0, Math.min(targetTop - (el.clientHeight - targetHeight) / 2, maxScroll))
  }
  isNearBottom.value = isAtBottom()
  highlightMessage(id)
  return true
}

/**
 * 引用条点击后的定位：已加载就直接滚过去；未加载就一页页补历史找。
 * 加载中不重复 loadMore，等 isLoadingMore 或 messages 变化后继续。
 */
const resolveQuoteLookup = async () => {
  const targetId = quoteLookupTargetId
  if (!targetId) return
  if (findMessageById(targetId)) {
    quoteLookupTargetId = ''
    clearQuoteNotice()
    const located = await scrollToMessageAndHighlight(targetId)
    if (!located) showQuoteNotice('原消息已加载，但暂时无法定位，请稍后再试')
    return
  }
  if (props.isLoadingMore) return
  if (!props.hasMore) {
    quoteLookupTargetId = ''
    showQuoteNotice('未找到原消息：可能已撤回、被删除或超出可加载范围')
    return
  }
  if (typeof props.loadMore !== 'function') {
    quoteLookupTargetId = ''
    showQuoteNotice('无法加载更早的消息，原消息未加载')
    return
  }
  const requested = props.loadMore()
  if (!requested) {
    quoteLookupTargetId = ''
    showQuoteNotice('加载更早的消息失败，原消息未加载')
  }
}

const jumpToQuotedMessage = (id) => {
  if (!id) return
  clearQuoteNotice()
  quoteLookupTargetId = id
  resolveQuoteLookup()
}

const scrollChatToBottom = async () => {
  await nextTick()
  const el = chatMessagesRef.value
  if (el) el.scrollTop = el.scrollHeight
  isNearBottom.value = true
}

const jumpToBottom = () => {
  const el = chatMessagesRef.value
  if (!el) return
  if (typeof el.scrollTo === 'function') {
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  } else {
    el.scrollTop = el.scrollHeight
  }
  isNearBottom.value = true
  const msgs = props.messages
  if (msgs.length) markMessageSeen(msgs[msgs.length - 1])
  unreadCount.value = 0
  saveScrollPosition()
}

let scrollSaveTimer = null
const saveScrollPosition = () => {
  const el = chatMessagesRef.value
  if (!el || !isReady.value) return
  try {
    const atBottom = isAtBottom()
    localStorage.setItem(
      SCROLL_STORAGE_KEY,
      JSON.stringify({
        scrollTop: el.scrollTop,
        wasAtBottom: atBottom,
        lastSeenId: lastSeenMessageId.value,
        lastSeenTs: lastSeenTimestamp.value,
        savedAt: Date.now(),
      })
    )
  } catch {}
}

const SCROLL_TOP_TRIGGER = 60

const triggerLoadMore = () => {
  if (typeof props.loadMore !== 'function') return
  if (props.isLoadingMore || !props.hasMore) return
  props.loadMore()
}

let previousScrollTop = Infinity

const getLastVisibleMessageId = () => {
  const el = chatMessagesRef.value
  if (!el) return ''
  const items = el.querySelectorAll('[data-mid]')
  if (!items.length) return ''
  const hasOffsetMetrics = typeof items[0].offsetTop === 'number' && typeof items[0].offsetHeight === 'number'
  if (hasOffsetMetrics) {
    const viewportBottom = el.scrollTop + el.clientHeight + 4
    let low = 0
    let high = items.length - 1
    let found = -1
    while (low <= high) {
      const mid = (low + high) >> 1
      const item = items[mid]
      const top = getItemTop(el, item)
      const visibleEdge = top + Math.min(item.offsetHeight, 24)
      if (visibleEdge <= viewportBottom) {
        found = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    return found >= 0 ? items[found].dataset.mid : ''
  }
  if (typeof el.getBoundingClientRect !== 'function') return ''
  const containerRect = el.getBoundingClientRect()
  let lastId = ''
  for (const item of items) {
    const rect = item.getBoundingClientRect()
    if (rect.bottom > containerRect.top && rect.top < containerRect.bottom) {
      lastId = item.dataset.mid
    }
  }
  return lastId
}

const advanceLastSeenId = (candidateId) => {
  if (!candidateId) return
  const msgs = props.messages
  const nextIdx = msgs.findIndex(m => m.id === candidateId)
  if (nextIdx === -1) return
  const currentIdx = getLastSeenIndex(msgs)
  if (nextIdx > currentIdx) {
    markMessageSeen(msgs[nextIdx])
  }
}

const updateLastSeenFromViewport = () => {
  advanceLastSeenId(getLastVisibleMessageId())
}

let scrollFrameId = null
const syncScrollState = () => {
  if (!isReady.value) return
  const el = chatMessagesRef.value
  if (!el) return
  const currentScrollTop = el.scrollTop
  const atBottom = isAtBottom()
  isNearBottom.value = atBottom
  if (atBottom) {
    const msgs = props.messages
    if (msgs.length) advanceLastSeenId(msgs[msgs.length - 1].id)
    unreadCount.value = 0
  } else {
    updateLastSeenFromViewport()
    recomputeUnreadFromLastSeen()
  }
  if (scrollSaveTimer) clearTimeout(scrollSaveTimer)
  scrollSaveTimer = setTimeout(saveScrollPosition, SCROLL_SAVE_DEBOUNCE)
  if (
    currentScrollTop <= SCROLL_TOP_TRIGGER &&
    currentScrollTop < previousScrollTop &&
    props.hasMore &&
    !props.isLoadingMore
  ) {
    triggerLoadMore()
  }
  previousScrollTop = currentScrollTop
}

const handleScroll = () => {
  if (!isReady.value) return
  if (typeof requestAnimationFrame !== 'function') {
    syncScrollState()
    return
  }
  if (scrollFrameId !== null) return
  scrollFrameId = requestAnimationFrame(() => {
    scrollFrameId = null
    syncScrollState()
  })
}

let hasInitializedPosition = false
let catchupRequested = false
let awaitingCatchup = false
let savedScrollCache = null
let pendingOwnScroll = false

const applyInitialScrollPosition = () => {
  const el = chatMessagesRef.value
  const msgs = props.messages
  if (!el || !msgs.length) return

  const hasPersistedSeen = Boolean(lastSeenMessageId.value || lastSeenTimestamp.value)
  if (!hasPersistedSeen && !savedScrollCache) {
    el.scrollTop = el.scrollHeight
    markMessageSeen(msgs[msgs.length - 1])
    unreadCount.value = 0
    isNearBottom.value = true
    previousScrollTop = el.scrollTop
    hasInitializedPosition = true
    isReady.value = true
    return
  }

  const idx = getLastSeenIndex(msgs)
  if (idx === -1 && props.hasMore && !catchupRequested && msgs.length < CATCHUP_HISTORY_LIMIT && typeof props.loadMore === 'function') {
    catchupRequested = true
    if (props.loadMore(CATCHUP_HISTORY_LIMIT)) {
      awaitingCatchup = true
      recomputeUnreadFromLastSeen()
      return
    }
  }

  if (idx >= 0) {
    const restoredScrolledUp = savedScrollCache && savedScrollCache.wasAtBottom === false && Number.isFinite(savedScrollCache.scrollTop)
    if (restoredScrolledUp) {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
      el.scrollTop = Math.min(Math.max(0, savedScrollCache.scrollTop), maxScroll)
    } else {
      const targetEl = el.querySelector(`[data-mid="${CSS.escape(msgs[idx].id)}"]`)
      if (targetEl && typeof targetEl.offsetTop === 'number' && typeof targetEl.offsetHeight === 'number') {
        const targetBottom = getItemTop(el, targetEl) + targetEl.offsetHeight
        el.scrollTop = Math.max(0, targetBottom - el.clientHeight)
      } else if (targetEl && typeof targetEl.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ block: 'end' })
      } else {
        el.scrollTop = el.scrollHeight
      }
    }
  } else {
    el.scrollTop = 0
  }

  isNearBottom.value = isAtBottom()
  recomputeUnreadFromLastSeen()
  previousScrollTop = el.scrollTop
  hasInitializedPosition = true
  isReady.value = true
}

const restoreScrollPosition = async () => {
  await nextTick()
  const el = chatMessagesRef.value
  if (!el) return

  const storedSeen = readStoredSeen()
  lastSeenMessageId.value = storedSeen.id
  lastSeenTimestamp.value = storedSeen.ts

  try {
    const raw = localStorage.getItem(SCROLL_STORAGE_KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      if (saved && Number.isFinite(saved.scrollTop)) {
        savedScrollCache = saved
        if (saved.lastSeenId) {
          const msgs = props.messages
          const savedIdx = msgs.findIndex(m => m.id === saved.lastSeenId)
          const currentIdx = getLastSeenIndex(msgs)
          const savedTs = Number(saved.lastSeenTs) || 0
          if (!lastSeenMessageId.value || savedIdx > currentIdx || (savedIdx === -1 && savedTs > lastSeenTimestamp.value)) {
            lastSeenMessageId.value = saved.lastSeenId
            if (savedTs > lastSeenTimestamp.value) lastSeenTimestamp.value = savedTs
          }
        }
      }
    }
  } catch {}

  if (props.messages.length > 0) {
    applyInitialScrollPosition()
  }
}

const submit = () => {
  if (!props.isLoggedIn) {
    emit('login')
    return
  }
  const content = chatInput.value.trim()
  if (!content) return
  const payload = buildReplyPayload(content)
  if (props.sendMessage(payload, geoLocation.value)) {
    localFailedError.value = ''
    clearChatReplyTarget()
    chatInput.value = ''
    pendingOwnScroll = true
    const msgs = props.messages
    if (msgs.length) markMessageSeen(msgs[msgs.length - 1])
    unreadCount.value = 0
    scrollChatToBottom()
  }
}

watch(
  () => props.failedDrafts,
  (drafts) => {
    const item = drafts[0]
    if (!item) return
    props.dismissFailed?.(item.clientId)
    if (item.error) localFailedError.value = item.error
    const parsed = parseReplyMessage(item.content)
    const text = parsed ? parsed.text : item.content
    if (!text || text.startsWith('[sticker:')) return
    if (!chatInput.value.trim()) {
      chatInput.value = text
      if (parsed?.replyToId) {
        const target = findMessageById(parsed.replyToId)
        if (target) setChatReplyTarget(target)
      }
    }
    nextTick(() => chatInputRef.value?.focus())
  },
  { deep: true }
)

watch(
  () => props.chatError,
  (val) => {
    if (val) localFailedError.value = ''
  }
)

const toggleStickerPanel = () => {
  showStickerPanel.value = !showStickerPanel.value
}

const closeStickerPanel = () => {
  showStickerPanel.value = false
}

const sendSticker = (id) => {
  if (!props.isLoggedIn) {
    emit('login')
    return
  }
  const payload = buildStickerMessage(id)
  if (!payload) return
  if (props.sendMessage(buildReplyPayload(payload), geoLocation.value)) {
    localFailedError.value = ''
    clearChatReplyTarget()
    pendingOwnScroll = true
    const msgs = props.messages
    if (msgs.length) markMessageSeen(msgs[msgs.length - 1])
    unreadCount.value = 0
    scrollChatToBottom()
  }
  closeStickerPanel()
}

const onChatInput = () => {
  if (showStickerPanel.value && chatInput.value.trim()) closeStickerPanel()
}

const onDocumentClick = (e) => {
  if (!showStickerPanel.value) return
  const panel = e.target?.closest?.('.chat-sticker-panel')
  const toggle = e.target?.closest?.('.chat-sticker-toggle')
  if (!panel && !toggle) closeStickerPanel()
}

let lastMetaWidth = -1
let measuredMetas = new WeakSet()
let metaFrameId = null

const runAdjustMetaOverflow = (force = false) => {
  const container = chatMessagesRef.value
  if (!container) return
  const width = container.clientWidth || 0
  if (force || width !== lastMetaWidth) {
    lastMetaWidth = width
    measuredMetas = new WeakSet()
  }
  const allMetas = container.querySelectorAll('.chat-message-meta')
  const dirty = []
  for (const meta of allMetas) {
    if (!measuredMetas.has(meta)) dirty.push(meta)
  }
  if (!dirty.length) return

  // 分阶段读写，避免 500 条消息循环内交替修改 class 与读取 scrollWidth 引发强制同步重排
  for (const meta of dirty) {
    meta.classList.remove('hide-date', 'hide-time', 'hide-location')
  }
  const needHideDate = dirty.filter(meta => meta.scrollWidth > meta.clientWidth)
  for (const meta of needHideDate) meta.classList.add('hide-date')

  const needHideTime = needHideDate.filter(meta => meta.scrollWidth > meta.clientWidth)
  for (const meta of needHideTime) meta.classList.add('hide-time')

  const needHideLocation = needHideTime.filter(meta => meta.scrollWidth > meta.clientWidth)
  for (const meta of needHideLocation) meta.classList.add('hide-location')

  for (const meta of dirty) measuredMetas.add(meta)
}

const adjustMetaOverflow = (force = false) => {
  nextTick(() => {
    if (typeof requestAnimationFrame !== 'function') {
      runAdjustMetaOverflow(force)
      return
    }
    if (metaFrameId !== null && !force) return
    if (metaFrameId !== null) cancelAnimationFrame(metaFrameId)
    metaFrameId = requestAnimationFrame(() => {
      metaFrameId = null
      runAdjustMetaOverflow(force)
    })
  })
}

let metaResizeObserver = null
const onWindowResize = () => adjustMetaOverflow(true)

onMounted(() => {
  restoreScrollPosition()
  document.addEventListener('click', onDocumentClick)
  detectGeo()
  adjustMetaOverflow()
  if (chatMessagesRef.value && typeof ResizeObserver !== 'undefined') {
    metaResizeObserver = new ResizeObserver(() => adjustMetaOverflow(true))
    metaResizeObserver.observe(chatMessagesRef.value)
  }
  window.addEventListener('resize', onWindowResize)
})

onUnmounted(() => {
  highlightToken += 1
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  if (quoteNoticeTimer) {
    clearTimeout(quoteNoticeTimer)
    quoteNoticeTimer = null
  }
  quoteLookupTargetId = ''
  if (scrollFrameId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(scrollFrameId)
    scrollFrameId = null
  }
  if (metaFrameId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(metaFrameId)
    metaFrameId = null
  }
  if (scrollSaveTimer) {
    clearTimeout(scrollSaveTimer)
    scrollSaveTimer = null
  }
  saveScrollPosition()
  document.removeEventListener('click', onDocumentClick)
  if (metaResizeObserver) {
    metaResizeObserver.disconnect()
    metaResizeObserver = null
  }
  window.removeEventListener('resize', onWindowResize)
})

const getOldestMessageId = () => (props.messages.length ? props.messages[0].id : '')
let lastOldestId = getOldestMessageId()
let scrollAnchor = null

watch(
  () => props.isLoadingMore,
  (loading) => {
    if (loading) return
    if (awaitingCatchup) {
      awaitingCatchup = false
      nextTick(() => applyInitialScrollPosition())
    }
    if (quoteLookupTargetId) nextTick(() => resolveQuoteLookup())
  }
)

watch(
  () => props.messages,
  (newList, oldList = []) => {
    const newLen = newList.length
    const oldLen = oldList.length
    const newOldestId = newLen ? newList[0].id : ''

    if (!hasInitializedPosition) {
      if (awaitingCatchup && newOldestId === lastOldestId && props.isLoadingMore) {
        recomputeUnreadFromLastSeen()
        return
      }
      lastOldestId = newOldestId
      if (newLen > 0) {
        nextTick(() => {
          if (awaitingCatchup) awaitingCatchup = false
          applyInitialScrollPosition()
          adjustMetaOverflow()
          if (quoteLookupTargetId) nextTick(() => resolveQuoteLookup())
        })
      }
      return
    }

    const olderPrepended = !!lastOldestId && newOldestId && newOldestId !== lastOldestId
      && newList.some(m => m.id === lastOldestId) && newLen > oldLen
    const topTrimmed = !!lastOldestId && newOldestId && newOldestId !== lastOldestId
      && !olderPrepended && oldList.some(m => m.id === newOldestId)

    const el = chatMessagesRef.value
    scrollAnchor = null
    if (el && (olderPrepended || topTrimmed)) {
      const anchorId = olderPrepended ? lastOldestId : newOldestId
      const anchorEl = el.querySelector(`[data-mid="${CSS.escape(anchorId)}"]`)
      if (anchorEl) {
        scrollAnchor = { id: anchorId, prevOffset: getItemTop(el, anchorEl), prevScrollTop: el.scrollTop }
      }
    }

    const oldIds = new Set(oldList.map(m => m.id))
    const previousNewest = oldList[oldList.length - 1]
    const newestTime = previousNewest ? getMessageTimestamp(previousNewest) : -Infinity
    const newlyAppended = !olderPrepended
      ? newList.filter(m => !oldIds.has(m.id) && getMessageTimestamp(m) >= newestTime)
      : []
    const ownConfirmed = pendingOwnScroll && props.currentUserId
      && newlyAppended.some(m => m.userId === props.currentUserId)

    nextTick().then(() => {
      const container = chatMessagesRef.value
      if (ownConfirmed) {
        pendingOwnScroll = false
        if (container) container.scrollTop = container.scrollHeight
        if (newLen) markMessageSeen(newList[newLen - 1])
        unreadCount.value = 0
        isNearBottom.value = true
      } else if (container && scrollAnchor) {
        const anchorEl = container.querySelector(`[data-mid="${CSS.escape(scrollAnchor.id)}"]`)
        if (anchorEl) {
          const delta = getItemTop(container, anchorEl) - scrollAnchor.prevOffset
          container.scrollTop = Math.max(0, scrollAnchor.prevScrollTop + delta)
        }
        scrollAnchor = null
        isNearBottom.value = isAtBottom()
        recomputeUnreadFromLastSeen()
      } else {
        isNearBottom.value = isAtBottom()
        recomputeUnreadFromLastSeen()
      }
      lastOldestId = newOldestId
      adjustMetaOverflow()
      if (quoteLookupTargetId) nextTick(() => resolveQuoteLookup())
    })
  },
  { deep: false }
)

watch(
  () => props.profiles,
  () => adjustMetaOverflow(true),
  { deep: true }
)

defineExpose({ scrollChatToBottom, jumpToBottom })
</script>

<style scoped>
.chat-container {
  color: white;
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
  min-height: 420px;
  height: 100%;
  position: relative;
}
.chat-popout-floating-btn {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.7);
  cursor: pointer;
  opacity: 0.65;
  transition: opacity 0.2s ease, background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}
.chat-popout-floating-btn:hover {
  opacity: 1;
  background: rgba(57, 197, 187, 0.2);
  border-color: rgba(57, 197, 187, 0.45);
  color: white;
}
.chat-popout-floating-btn:focus-visible {
  outline: 2px solid rgba(57, 197, 187, 0.6);
  outline-offset: 2px;
}
.chat-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
}
.chat-heading { min-width: 0; }
.chat-title { font-size: 1rem; font-weight: 600; margin-bottom: 0.25rem; }
.chat-subtitle { font-size: 0.78rem; color: rgba(255, 255, 255, 0.6); }
.chat-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex-shrink: 0;
}
.chat-presence {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.35rem 0.65rem;
  border-radius: 999px;
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.75);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
}
.chat-presence.connected {
  color: rgba(144, 238, 144, 0.95);
  border-color: rgba(76, 175, 80, 0.35);
  background: rgba(76, 175, 80, 0.12);
}
.chat-presence-dot { width: 7px; height: 7px; border-radius: 50%; background: #777; }
.chat-presence.connected .chat-presence-dot {
  background: #4caf50;
  box-shadow: 0 0 8px rgba(76, 175, 80, 0.6);
}
.chat-popout-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: rgba(255, 255, 255, 0.78);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  cursor: pointer;
  transition: all 0.2s ease;
}
.chat-popout-btn:hover {
  color: rgba(255, 255, 255, 0.95);
  background: rgba(57, 197, 187, 0.2);
  border-color: rgba(57, 197, 187, 0.4);
}
.chat-messages-wrapper {
  position: relative;
  flex: 1 1 auto;
  min-height: 230px;
  max-height: 42vh;
  display: flex;
}
.chat-messages {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-anchor: none;
  padding: 0.8rem;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  background: rgba(0, 0, 0, 0.18);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
}
.chat-messages::-webkit-scrollbar { width: 6px; }
.chat-messages::-webkit-scrollbar-track { background: rgba(255, 255, 255, 0.05); border-radius: 3px; }
.chat-messages::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.2); border-radius: 3px; }
.chat-empty { margin: auto; text-align: center; font-size: 0.85rem; color: rgba(255, 255, 255, 0.45); }
.chat-history-status {
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 0.35rem 0;
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.55);
}
.chat-history-end { color: rgba(255, 255, 255, 0.35); }
.chat-history-loading {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: rgba(255, 255, 255, 0.65);
}
.chat-history-spinner {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.2);
  border-top-color: rgba(57, 197, 187, 0.85);
  animation: chat-spin 0.8s linear infinite;
}
@keyframes chat-spin {
  to { transform: rotate(360deg); }
}
.chat-load-more-btn {
  padding: 0.3rem 0.85rem;
  border-radius: 999px;
  font-size: 0.72rem;
  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.18);
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
}
.chat-load-more-btn:hover {
  background: rgba(57, 197, 187, 0.2);
  border-color: rgba(57, 197, 187, 0.4);
}
.chat-message-group {
  display: flex;
  gap: 0.55rem;
  align-items: flex-start;
  align-self: flex-start;
  max-width: 92%;
  margin-top: 0.7rem;
}
.chat-message-group.own {
  align-self: flex-end;
  flex-direction: row-reverse;
}
.chat-avatar {
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 0.85rem;
  font-weight: 600;
  line-height: 1;
  user-select: none;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.25);
}
.chat-avatar.has-image {
  background: rgba(255, 255, 255, 0.08);
  text-shadow: none;
}
.chat-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
/* 整组合并到同一个气泡容器 */
.chat-message-bubble {
  min-width: 0;
  padding: 0.45rem 0.75rem 0.55rem;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.chat-message-group.own .chat-message-bubble {
  background: rgba(57, 197, 187, 0.18);
  border-color: rgba(57, 197, 187, 0.3);
}
.chat-message-meta {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
  font-size: 0.72rem;
  color: rgba(255, 255, 255, 0.5);
  overflow: hidden;
}
.chat-message-group.own .chat-message-meta { justify-content: flex-end; }
.chat-message-name {
  flex-shrink: 0;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: rgba(255, 255, 255, 0.78);
}
.chat-message-location {
  flex-shrink: 0;
  white-space: nowrap;
  padding: 0.06rem 0.3rem;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  font-size: 0.66rem;
  color: rgba(255, 255, 255, 0.45);
}
.chat-message-time-date,
.chat-message-time-hm { flex-shrink: 0; white-space: nowrap; opacity: 0.7; }
.chat-message-meta.hide-date .chat-message-time-date,
.chat-message-meta.hide-time .chat-message-time-hm,
.chat-message-meta.hide-location .chat-message-location { display: none; }
.chat-message-item {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  line-height: 1.5;
  font-size: 0.9rem;
  padding-top: 0.1rem;
  position: relative;
}
.chat-message-item + .chat-message-item {
  margin-top: 0.18rem;
}
.chat-message-actions {
  position: absolute;
  top: -8px;
  right: -4px;
  opacity: 0;
  transition: opacity 0.15s ease;
  z-index: 2;
}
.chat-message-item:hover .chat-message-actions { opacity: 1; }
.chat-message-item.chat-pending { opacity: 0.75; }
.chat-message-item.chat-message-highlight {
  border-radius: 6px;
  animation: chat-quote-highlight 1.5s ease-out;
}
@keyframes chat-quote-highlight {
  0% {
    background: rgba(57, 197, 187, 0.38);
    box-shadow: 0 0 0 1px rgba(57, 197, 187, 0.65);
  }
  100% {
    background: transparent;
    box-shadow: 0 0 0 1px rgba(57, 197, 187, 0);
  }
}
.chat-pending-status {
  flex-shrink: 0;
  color: rgba(255, 255, 255, 0.45);
}
.chat-reply-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 20, 26, 0.92);
  color: rgba(255, 255, 255, 0.65);
  cursor: pointer;
  transition: color 0.2s ease, background 0.2s ease;
}
.chat-reply-btn:hover {
  color: #fff;
  background: rgba(57, 197, 187, 0.4);
}
@media (hover: none) {
  .chat-message-actions { opacity: 0.4; }
}
.chat-reply-quote {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  max-width: 240px;
  margin: 0 0 0.2rem;
  padding: 0.22rem 0.5rem;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-left: 2px solid rgba(57, 197, 187, 0.55);
  background: rgba(0, 0, 0, 0.34);
  font-size: 0.74rem;
  line-height: 1.4;
  color: rgba(255, 255, 255, 0.55);
  overflow: hidden;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
}
.chat-reply-quote:hover {
  background: rgba(0, 0, 0, 0.42);
  border-color: rgba(57, 197, 187, 0.4);
}
.chat-reply-quote:focus-visible {
  outline: 2px solid rgba(57, 197, 187, 0.6);
  outline-offset: 1px;
}
.chat-message-group.own .chat-reply-quote { background: rgba(0, 0, 0, 0.28); }
.chat-message-group.own .chat-reply-quote:hover { background: rgba(0, 0, 0, 0.36); }
.chat-reply-quote-name {
  flex-shrink: 0;
  font-weight: 600;
  color: rgba(57, 197, 187, 0.9);
}
.chat-reply-quote-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-reply-quote-missing {
  border-style: dashed;
  border-left-style: dashed;
  background: rgba(0, 0, 0, 0.26);
}
.chat-reply-quote-missing .chat-reply-quote-text { flex: 1; }
.chat-reply-quote-missing-text { color: rgba(255, 255, 255, 0.62); }
.chat-reply-quote-missing-hint {
  flex-shrink: 0;
  font-size: 0.68rem;
  color: rgba(57, 197, 187, 0.8);
  opacity: 0.85;
}
.chat-reply-quote-sticker,
.chat-reply-quote-music,
.chat-reply-quote-countdown {
  align-items: center;
  max-width: 260px;
}
.chat-quote-sticker {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}
.chat-quote-sticker img {
  display: block;
  width: auto;
  height: auto;
  max-width: 88px;
  max-height: 88px;
  object-fit: contain;
  border-radius: 6px;
  opacity: 0.88;
  filter: brightness(0.9);
}
.chat-quote-music {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  max-width: 230px;
  padding: 0.3rem 0.4rem;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.28);
}
.chat-quote-music-cover {
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  border-radius: 6px;
  object-fit: cover;
  display: block;
  opacity: 0.85;
  filter: brightness(0.85);
}
.chat-quote-music-cover-fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.4);
}
.chat-quote-music-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}
.chat-quote-music-name {
  font-size: 0.78rem;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.75);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-quote-music-playlist {
  font-size: 0.68rem;
  color: rgba(255, 255, 255, 0.45);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-quote-countdown {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  max-width: 230px;
  padding: 0.3rem 0.4rem;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.28);
}
.chat-quote-countdown-icon {
  flex-shrink: 0;
  color: rgba(57, 197, 187, 0.6);
}
.chat-quote-countdown-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}
.chat-quote-countdown-title {
  font-size: 0.78rem;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.75);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-quote-countdown-meta {
  font-size: 0.68rem;
  color: rgba(255, 255, 255, 0.45);
  white-space: nowrap;
}
.chat-replying-bar {
  display: flex;
  align-items: flex-start;
  gap: 0.45rem;
  padding: 0.4rem 0.65rem;
  border-radius: 8px;
  font-size: 0.76rem;
  color: rgba(255, 255, 255, 0.65);
  background: rgba(57, 197, 187, 0.1);
  border: 1px solid rgba(57, 197, 187, 0.28);
}
.chat-replying-bar > svg { flex-shrink: 0; margin-top: 0.12rem; color: rgba(57, 197, 187, 0.85); }
.chat-replying-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}
.chat-replying-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-replying-label b { color: rgba(255, 255, 255, 0.85); font-weight: 600; }
.chat-quote-preview {
  max-width: 100%;
  margin: 0;
}
.chat-replying-cancel {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.6);
  cursor: pointer;
  transition: color 0.2s ease, background 0.2s ease;
}
.chat-replying-cancel:hover { color: #fff; background: rgba(255, 255, 255, 0.2); }
.chat-jump-to-bottom {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  height: 32px;
  padding: 0 7px;
  box-sizing: border-box;
  border-radius: 999px;
  color: #fff;
  background: rgba(57, 197, 187, 0.88);
  border: 1px solid rgba(57, 197, 187, 0.95);
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
  transition: transform 0.2s ease, background 0.2s ease, opacity 0.2s ease;
  z-index: 2;
}
.chat-jump-to-bottom:hover { background: rgba(57, 197, 187, 1); transform: translateY(-1px); }
.chat-jump-badge {
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1;
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei UI', 'Hiragino Sans GB', 'Noto Sans SC', sans-serif;
  transform: translateY(0.5px);
}
.chat-jump-fade-enter-active, .chat-jump-fade-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.chat-jump-fade-enter-from, .chat-jump-fade-leave-to { opacity: 0; transform: translateY(6px); }
.chat-jump-fade-enter-to, .chat-jump-fade-leave-from { opacity: 1; transform: translateY(0); }
.chat-error {
  padding: 0.55rem 0.7rem;
  border-radius: 8px;
  font-size: 0.78rem;
  color: rgba(255, 210, 210, 0.95);
  background: rgba(244, 67, 54, 0.16);
  border: 1px solid rgba(244, 67, 54, 0.28);
}
.chat-quote-notice {
  padding: 0.55rem 0.7rem;
  border-radius: 8px;
  font-size: 0.78rem;
  color: rgba(255, 236, 190, 0.95);
  background: rgba(255, 193, 7, 0.12);
  border: 1px solid rgba(255, 193, 7, 0.32);
}
.chat-form { display: flex; gap: 0.6rem; align-items: center; }
.chat-input-wrapper {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0 0.4rem 0 0.65rem;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 8px;
  transition: all 0.3s ease;
}
.chat-input-wrapper:focus-within {
  border-color: rgba(57, 197, 187, 0.55);
  background: rgba(255, 255, 255, 0.12);
  box-shadow: 0 0 0 3px rgba(57, 197, 187, 0.08);
}
.chat-sticker-toggle {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.65);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.chat-sticker-toggle:hover:not(:disabled) {
  color: white;
  background: rgba(57, 197, 187, 0.18);
}
.chat-sticker-toggle.active {
  color: #39c5bb;
  background: rgba(57, 197, 187, 0.2);
}
.chat-sticker-toggle:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.chat-sticker-panel {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 0;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
  padding: 10px;
  background: rgba(18, 20, 26, 0.96);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
  z-index: 10;
  max-width: 280px;
}
.chat-sticker-item {
  width: 48px;
  height: 48px;
  padding: 4px;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 8px;
  cursor: pointer;
  transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease;
  display: flex;
  align-items: center;
  justify-content: center;
}
.chat-sticker-item:hover {
  background: rgba(57, 197, 187, 0.18);
  border-color: rgba(57, 197, 187, 0.4);
  transform: scale(1.08);
}
.chat-sticker-item img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.sticker-pop-enter-active, .sticker-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.sticker-pop-enter-from, .sticker-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}
.chat-input {
  flex: 1;
  min-width: 0;
  padding: 0.65rem 0;
  background: transparent;
  border: none;
  color: white;
  font-size: 0.9rem;
  transition: none;
}
.chat-input:focus { outline: none; }
.chat-input::placeholder { color: rgba(255, 255, 255, 0.4); }
.chat-input:disabled { opacity: 0.55; cursor: not-allowed; }
.chat-sticker {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.chat-sticker-message {
  max-width: 120px;
  max-height: 120px;
  border-radius: 6px;
  display: block;
  object-fit: contain;
  margin: 2px 0;
}
.chat-music-card {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.45rem;
  margin: 2px 0;
  max-width: 240px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease, transform 0.15s ease;
}
.chat-music-card:hover {
  background: rgba(65, 128, 209, 0.16);
  border-color: rgba(65, 128, 209, 0.45);
}
.chat-music-card:active {
  transform: scale(0.97);
}
.chat-music-card:focus-visible {
  outline: 2px solid rgba(65, 128, 209, 0.6);
  outline-offset: 2px;
}
.chat-music-card-own {
  background: rgba(57, 197, 187, 0.1);
  border-color: rgba(57, 197, 187, 0.3);
}
.chat-music-cover {
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  object-fit: cover;
  display: block;
}
.chat-music-cover-fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.5);
}
.chat-music-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.chat-music-name {
  font-size: 0.85rem;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.92);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-music-playlist {
  font-size: 0.72rem;
  color: rgba(255, 255, 255, 0.55);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-countdown-card {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 0.65rem;
  margin: 2px 0;
  max-width: 240px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
}
.chat-countdown-icon {
  flex-shrink: 0;
  color: rgba(57, 197, 187, 0.85);
}
.chat-countdown-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.chat-countdown-title {
  font-size: 0.85rem;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.92);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chat-countdown-meta {
  font-size: 0.72rem;
  color: rgba(255, 255, 255, 0.55);
  white-space: nowrap;
}
@media (max-width: 480px) {
  .chat-sticker-panel { grid-template-columns: repeat(5, 1fr); max-width: 240px; }
  .chat-sticker-item { width: 40px; height: 40px; }
}
.action-btn {
  padding: 0.4rem 0.8rem;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.3);
  background: rgba(255, 255, 255, 0.1);
  color: white;
  font-size: 0.75rem;
  cursor: pointer;
  transition: all 0.3s ease;
}
.action-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.2); }
.action-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.chat-send-btn {
  flex-shrink: 0;
  padding: 0.65rem 1rem;
  background: rgba(57, 197, 187, 0.3);
  border-color: rgba(57, 197, 187, 0.5);
}
.chat-send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.chat-login-tip {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.8rem;
  padding: 0.75rem 0.9rem;
  border-radius: 10px;
  font-size: 0.8rem;
  color: rgba(255, 255, 255, 0.7);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

@media (max-width: 768px) {
  .chat-container { min-height: 360px; }
  .chat-header { flex-direction: column; align-items: flex-start; gap: 0.75rem; }
  .chat-header-actions { align-self: flex-end; }
  .chat-messages-wrapper { min-height: 220px; max-height: 38vh; }
  .chat-send-btn { flex-shrink: 0; }
  .chat-login-tip { flex-direction: column; align-items: stretch; }
}
</style>
