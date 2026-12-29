/**
 * 歌单内搜索（2026-12-16）
 *
 * APlayer 本身没有搜索框，但它的列表就是一个 `.aplayer-list > ol > li` 的普通 DOM，
 * 而且 `player.list.audios` 里的顺序和每个 li 一一对应。所以这里在列表顶部插入
 * 一个搜索栏，按歌名 / 歌手过滤 li 的显示；点结果时仍走 APlayer 原来的点击逻辑。
 *
 * 几个注意点：
 *   · 搜索栏在 APlayer 的列表里，点击事件会冒泡到 APlayer 的列表点击处理，
 *     它会去找 `.aplayer-list-index` 并报错，所以搜索栏本身要 stopPropagation。
 *   · 点了某首歌之后自动清空搜索，恢复完整歌单，上一首/下一首就不会在隐藏歌里乱跳。
 *   · 换歌单 / 调音质时 APlayer 会 clear + add，搜索状态跟着重置。
 *   · APlayer 的列表有 max-height（由 listMaxHeight 配置，当前是 200px），多出一条 36px
 *     的搜索栏，要把外层的 max-height 跟着加 36px，否则会被裁掉；折叠时 APlayer 用
 *     !important 把 max-height 设成 0，所以不影响收起来。
 */

const SEARCH_BAR_HEIGHT = 36

const matchesQuery = (audio, query) => {
  if (!query) return true
  const text = `${audio?.name || ''} ${audio?.artist || ''}`.toLocaleLowerCase()
  return text.includes(query)
}

export const installPlaylistSearch = (player) => {
  if (!player || player.__mikuPlaylistSearchInstalled) return
  const container = player.container
  const list = container?.querySelector('.aplayer-list')
  const ol = list?.querySelector('ol')
  if (!list || !ol) return
  player.__mikuPlaylistSearchInstalled = true

  const header = document.createElement('div')
  header.className = 'miku-playlist-search'
  header.innerHTML = `
    <input class="miku-playlist-search-input" type="text" placeholder="搜索歌名 / 歌手" autocomplete="off" spellcheck="false" aria-label="搜索歌单里的歌曲">
    <span class="miku-playlist-search-count" aria-live="polite"></span>
    <button class="miku-playlist-search-clear" type="button" title="清空搜索" aria-label="清空搜索">×</button>
  `
  const input = header.querySelector('.miku-playlist-search-input')
  const count = header.querySelector('.miku-playlist-search-count')
  const clearButton = header.querySelector('.miku-playlist-search-clear')
  list.insertBefore(header, ol)

  // 列表外层原本是 max-height:200px；把搜索栏占的高度补上，内层 ol 仍保持 200px 滚动。
  const olMaxHeight = parseFloat(ol.style.maxHeight)
  if (Number.isFinite(olMaxHeight) && olMaxHeight > 0) {
    list.style.maxHeight = `${olMaxHeight + SEARCH_BAR_HEIGHT}px`
  }

  const applyFilter = () => {
    const query = input.value.trim().toLocaleLowerCase()
    const items = ol.querySelectorAll('li')
    const audios = player.list?.audios || []
    let visible = 0
    items.forEach((item, index) => {
      const hit = matchesQuery(audios[index], query)
      item.style.display = hit ? '' : 'none'
      if (hit) visible += 1
    })
    if (query) ol.scrollTop = 0
    count.textContent = query ? (visible ? `${visible}/${items.length}` : '没找到') : ''
    // CSS 里默认是 display:none，这里要用具体值把它显出来（空字符串会退回 CSS 的 none）
    clearButton.style.display = query ? 'inline-block' : 'none'
  }

  const clearSearch = (focus = false) => {
    input.value = ''
    applyFilter()
    if (focus) input.focus()
  }

  // 搜索栏不能触发 APlayer 自己的列表点击处理（它假设每个点击目标都是歌名 li）
  header.addEventListener('click', (event) => event.stopPropagation())

  input.addEventListener('input', applyFilter)
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      clearSearch(true)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const firstVisible = [...ol.querySelectorAll('li')].find((item) => item.style.display !== 'none')
      if (firstVisible) firstVisible.click()
    }
  })
  clearButton.addEventListener('click', (event) => {
    event.stopPropagation()
    clearSearch(true)
  })

  // 点某首歌播放后，把筛选清掉，恢复完整歌单（并滚回当前播放的歌曲）。
  // 这个 listener 是在 APlayer 构造之后注册的，所以 APlayer 的点击处理会先跑。
  list.addEventListener('click', (event) => {
    if (!input.value.trim()) return
    const item = event.target.closest?.('li')
    if (!item) return
    window.setTimeout(() => {
      if (!input.value.trim()) return
      input.value = ''
      applyFilter()
      const index = player.list?.index || 0
      ol.scrollTop = index * 33
    }, 0)
  })

  // 换歌单 / 调音质会 clear + add，搜索状态跟着重置
  player.on('listclear', () => {
    input.value = ''
    window.setTimeout(applyFilter, 0)
  })
  player.on('listadd', () => {
    window.setTimeout(applyFilter, 0)
  })

  applyFilter()
}
