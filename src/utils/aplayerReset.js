const suppressedPlayers = new WeakSet()

export const isListSwitchSuppressed = (ap) => Boolean(ap && suppressedPlayers.has(ap))

// APlayer 1.10.1 将 2 秒报错自动跳曲定时器存为闭包变量 skipTime，仅在内部监听到 listswitch 时清理
export const cancelPendingErrorSkip = (ap) => {
  if (!ap?.events || typeof ap.events.trigger !== 'function') return
  suppressedPlayers.add(ap)
  try {
    ap.events.trigger('listswitch', { index: ap.list?.index ?? 0 })
  } finally {
    suppressedPlayers.delete(ap)
  }
}

export const replaceAPlayerSongs = (ap, nextSongs, { switchIndex = -1, autoPlay = false } = {}) => {
  if (!ap) return
  ap.pause()
  cancelPendingErrorSkip(ap)
  ap.list.clear()

  const list = Array.isArray(nextSongs) ? nextSongs : []
  if (list.length === 0) return

  ap.list.add(list)
  if (ap.container?.style?.opacity === '0') {
    ap.container.style.opacity = '1'
  }

  if (switchIndex >= 0 && switchIndex < list.length) {
    ap.list.switch(switchIndex)
  } else if (ap.list.index < 0 || ap.list.index >= list.length) {
    ap.list.switch(0)
  }

  if (autoPlay) {
    ap.play()
  }
}

export const installAPlayerErrorGuard = (
  ap,
  { onErrorToast, onCircuitBreak, maxThreshold = 5 } = {}
) => {
  if (!ap || typeof ap.on !== 'function') return
  let consecutiveErrors = 0
  const reset = () => { consecutiveErrors = 0 }

  ap.on('listclear', reset)
  ap.on('listadd', reset)
  ap.on('canplay', reset)
  ap.on('playing', reset)

  ap.on('error', () => {
    const total = ap.list?.audios?.length || 0
    if (total === 0) return

    consecutiveErrors += 1
    const maxRetries = Math.min(maxThreshold, total)
    if (consecutiveErrors >= maxRetries) {
      consecutiveErrors = 0
      ap.pause()
      cancelPendingErrorSkip(ap)
      onCircuitBreak?.()
      onErrorToast?.(total <= 1 ? '当前歌曲加载失败，已暂停播放' : '歌曲连续加载失败，已暂停播放')
      return
    }
    onErrorToast?.('当前歌曲加载失败，正在尝试下一首…')
  })
}
