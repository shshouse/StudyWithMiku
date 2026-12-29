import { ref } from 'vue'
import { buildReplyMessage } from '../data/replyMessage.js'

/**
 * 聊天室的“正在引用哪条消息”共享状态（2026-12-30）。
 * ChatPanel 用它渲染回复预览；PomodoroTimer 在分享音乐/倒数日时也用它，
 * 这样分享动作不在聊天面板里也能带上引用。
 */
export const chatReplyingTo = ref(null)

export const setChatReplyTarget = (message) => {
  chatReplyingTo.value = message || null
}

export const clearChatReplyTarget = () => {
  chatReplyingTo.value = null
}

/** 把文字/表情包/音乐/倒数日内容包成带引用的 payload（不修改当前引用状态）。 */
export const buildReplyPayload = (content) => {
  const target = chatReplyingTo.value
  return target?.id ? buildReplyMessage(target.id, content) : content
}
