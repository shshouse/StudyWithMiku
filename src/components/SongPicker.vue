<template>
  <section v-show="visible" class="picker" @keydown.stop @keydown.esc="close">
    <div class="actions" v-show="!mode">
      <button type="button" class="action" @click="open('filter')"><Search :size="15" /><span>搜本歌单</span></button>
      <button type="button" class="action add-action" @click="open('add')"><ListPlus :size="16" /><span>添加歌曲</span></button>
      <span class="count">{{ player.list.audios.length }} 首</span>
    </div>
    <form ref="form" v-show="mode" @submit.prevent="mode === 'add' ? searchOnline() : null">
      <button type="button" aria-label="返回歌单" title="返回歌单" @click="close"><ChevronLeft :size="18" /></button>
      <span class="mode-label">{{ mode === 'filter' ? '筛选当前歌单' : '搜索并添加' }}</span>
      <select v-if="mode === 'add'" v-model="searchSource" aria-label="搜索平台" class="source-select">
        <option v-for="source in SEARCH_SOURCES" :key="source.value" :value="source.value">{{ source.label }}</option>
      </select>
      <input ref="input" v-model="text" maxlength="80" :placeholder="mode === 'filter' ? '输入歌名或歌手' : `输入${selectedSourceLabel}歌曲名或歌手`" :aria-label="mode === 'filter' ? '筛选当前歌单' : `搜索${selectedSourceLabel}歌曲`" enterkeyhint="search" autocomplete="off" />
      <button v-if="text" type="button" title="清空" aria-label="清空" @click="clearText"><X :size="15" /></button>
      <button v-if="mode === 'add'" type="submit" class="search-submit" :disabled="!query || busy"><Search :size="14" />搜索</button>
    </form>

    <div v-if="mode === 'filter' && query" class="results">
      <p v-if="!filtered.length" class="empty">本歌单没有匹配歌曲</p>
      <button v-for="{ song, index } in filtered" :key="index" class="result filter-result" @click="playLocal(index)">
        <Play :size="13" /><strong>{{ song.name }}</strong><span>{{ song.artist }}</span>
      </button>
    </div>
    <div v-if="mode === 'add' && query" class="results">
      <p v-if="!onlineSearched && !busy" class="empty">点击「搜索」查找{{ selectedSourceLabel }}歌曲</p>
      <p v-else-if="busy || error || !onlineResults.length" class="empty" role="status">{{ busy ? '正在搜索…' : error || '没有找到匹配歌曲' }}</p>
      <div v-for="song in onlineResults" :key="songKey(song)" class="result add-result">
        <div class="song-copy"><strong>{{ song.name }}</strong><span>{{ song.artist }}</span></div>
        <button type="button" class="placement" :disabled="alreadyInList(song)" @click="add(song, 'end')"><Check v-if="alreadyInList(song)" :size="13" /><Plus v-else :size="13" />末尾</button>
        <button type="button" class="placement next" :disabled="alreadyInList(song)" @click="add(song, 'next')"><Check v-if="alreadyInList(song)" :size="13" /><SkipForward v-else :size="13" />下一首</button>
      </div>
    </div>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  </section>
</template>

<script setup>
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { Check, ChevronLeft, ListPlus, Play, Plus, Search, SkipForward, X } from 'lucide-vue-next'
import { useMusic } from '../composables/useMusic.js'
import { searchSongs, SEARCH_SOURCES } from '../services/meting.js'

const props = defineProps({ player: { type: Object, required: true } })
const emit = defineEmits(['focus-change'])
const { addSongToQueue, bitrate, loading } = useMusic()
const visible = ref(false)
const mode = ref('')
const text = ref('')
const input = ref(null)
const form = ref(null)
const onlineResults = ref([])
const onlineSearched = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')
const searchSource = ref('netease')
const selectedSourceLabel = computed(() => SEARCH_SOURCES.find(source => source.value === searchSource.value)?.label || '网易云')
const query = computed(() => text.value.trim().toLocaleLowerCase())
const filtered = computed(() => props.player.list.audios.map((song, index) => ({ song, index }))
  .filter(({ song }) => `${song.name} ${song.artist}`.toLocaleLowerCase().includes(query.value)))
const queuedKeys = computed(() => new Set(props.player.list.audios.map(songKey).filter(Boolean)))
let request
let noticeTimer
const observer = new MutationObserver(syncVisibility)
function syncVisibility() {
  const root = props.player.container
  visible.value = !root.classList.contains('aplayer-narrow') && !root.querySelector('.aplayer-list-hide')
  if (!visible.value && mode.value) close()
}
onMounted(() => {
  syncVisibility()
  for (const node of [props.player.container, props.player.template.list]) {
    observer.observe(node, { attributes: true, attributeFilter: ['class'] })
  }
})
onBeforeUnmount(() => { observer.disconnect(); resetSearch() })
function resetSearch() {
  request?.abort()
  request = undefined
  clearTimeout(noticeTimer)
  busy.value = false
  onlineResults.value = []
  onlineSearched.value = false
  error.value = notice.value = ''
}
watch([text, searchSource, bitrate], resetSearch, { flush: 'sync' })
function open(target) {
  mode.value = target
  text.value = ''
  emit('focus-change', true)
  // Focus during the user's tap so mobile keyboards open immediately.
  form.value.style.display = 'flex'
  input.value.focus({ preventScroll: true })
}
function close() {
  mode.value = ''
  text.value = ''
  input.value?.blur()
  emit('focus-change', false)
}
function clearText() {
  text.value = ''
  input.value?.focus({ preventScroll: true })
}

async function searchOnline() {
  if (mode.value !== 'add' || !query.value || busy.value) return
  const controller = request = new AbortController()
  busy.value = true
  onlineSearched.value = true
  onlineResults.value = []
  error.value = ''
  try {
    const results = await searchSongs(text.value.trim(), bitrate.value, controller.signal, searchSource.value)
    if (request === controller) onlineResults.value = results
  } catch {
    if (request === controller) error.value = '搜索服务暂时不可用，请稍后重试'
  } finally {
    if (request === controller) {
      request = undefined
      busy.value = false
    }
  }
}
function songKey(song) {
  if (song.source && song.sourceId) return `${song.source}:${song.sourceId}`
  // Older cached playlists may only identify a track in its Meting URL.
  try {
    const params = new URL(song.url, location.href).searchParams
    const source = song.source || params.get('server')
    const id = song.sourceId || params.get('id')
    if (source && id) return `${source}:${id}`
  } catch { /* local song without a provider ID */ }
}
function alreadyInList(song) {
  return queuedKeys.value.has(songKey(song))
}
function add(song, placement) {
  if (loading.value) { notice.value = '歌单正在加载，请稍后再添加'; return }
  if (alreadyInList(song)) { notice.value = '这首歌已经在当前歌单里了'; return }
  if (!addSongToQueue(song, placement)) { notice.value = '添加失败，请重试'; return }
  notice.value = placement === 'next' ? `已设为下一首：${song.name}` : `已添加到歌单末尾：${song.name}`
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = '' }, 2500)
}
function playLocal(index) {
  const player = props.player
  if (loading.value) { notice.value = '歌单正在加载，请稍后重试'; return }
  if (index !== player.list.index) player.list.switch(index)
  player.play()
  close()
}
</script>

<style scoped>
.picker { position:fixed; left:0; bottom:calc(65px + min(200px,42dvh)); width:min(400px,100%); z-index:110; overflow:visible; background:#fff; color:#647077; font:13px Arial,sans-serif; border:1px solid #e7ecec; border-bottom:0; border-radius:8px 8px 0 0; box-shadow:0 -7px 24px #172b3414; }
.actions,form { height:42px; display:flex; align-items:center; gap:6px; padding:0 9px; background:#fff; border-bottom:1px solid #edf0f0; border-radius:8px 8px 0 0; }
.action { flex:1; height:32px; display:flex; align-items:center; justify-content:center; gap:6px; border:1px solid #e6eceb; border-radius:7px; background:#fff; color:#4c6365; font-size:12px; cursor:pointer; }
.action:hover { background:#f0f9f8; border-color:#cae9e6; }
.action svg { color:#26998f; }
.add-action { background:#eff9f7; color:#227c76; }
.count { flex:none; padding:0 5px; font-size:11px; color:#929c9e; }
form button { flex:none; min-width:30px; height:32px; display:flex; justify-content:center; align-items:center; border:0; background:none; color:#758387; cursor:pointer; }
.mode-label { flex:none; color:#288f87; font-size:11px; white-space:nowrap; }
.source-select { flex:none; max-width:75px; height:27px; padding:0 2px; border:1px solid #e5edeb; border-radius:5px; background:#fff; color:#526765; font-size:10px; }
input { flex:1; min-width:0; height:34px; padding:0 5px; outline:none; border:0; background:transparent; color:#344247; font:14px Arial,sans-serif; caret-color:#168980; user-select:text; -webkit-user-select:text; pointer-events:auto; }
input::placeholder { color:#aab3b4; }
.search-submit { gap:3px; padding:0 6px; color:#17877e; font-size:11px; white-space:nowrap; }
.search-submit:disabled { color:#acb5b5; }
.results { position:absolute; left:-1px; right:-1px; top:100%; max-height:min(210px,45dvh); overflow:auto; background:#fff; border:1px solid #e7ecec; border-top:0; box-shadow:0 7px 24px #172b3414; }
.result { box-sizing:border-box; width:100%; min-height:38px; display:flex; align-items:center; gap:8px; padding:4px 9px 4px 13px; border:0; border-bottom:1px solid #f1f3f3; border-radius:0; background:#fff; color:#506064; text-align:left; }
.filter-result { appearance:none; -webkit-appearance:none; box-shadow:none; cursor:pointer; }
.filter-result:hover { background:#f2faf9; }
.filter-result:focus-visible { outline:2px solid #329a91; outline-offset:-2px; }
.result strong { flex:1; min-width:0; overflow:hidden; color:#354348; font-size:12px; font-weight:400; text-overflow:ellipsis; white-space:nowrap; }
.result span { max-width:31%; overflow:hidden; color:#929d9e; font-size:11px; text-overflow:ellipsis; white-space:nowrap; }
.filter-result svg { flex:none; color:#329a91; }
.song-copy { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.placement { flex:none; min-width:51px; height:28px; display:flex; align-items:center; justify-content:center; gap:3px; border:1px solid #dcebe9; border-radius:6px; background:#f5fbfa; color:#398a83; font-size:10px; white-space:nowrap; cursor:pointer; }
.placement.next { border-color:#b9dfdb; background:#eaf7f5; color:#217c75; }
.placement:disabled { color:#99a5a4; background:#f4f5f5; cursor:default; }
.empty,.notice { margin:0; padding:13px 10px; color:#899596; font-size:11px; text-align:center; }
.notice { position:absolute; bottom:100%; left:0; right:0; padding:8px; background:#f1f9f8; color:#367e79; }
@media (pointer:coarse) {
  .actions,form { height:48px; gap:4px; padding:0 6px; }
  .mode-label { display:none; }
  input,.source-select { font-size:16px; height:40px; }
  .source-select { max-width:96px; }
  .action,form button,.placement { min-height:40px; }
  form button { min-width:36px; }
  .result { min-height:44px; }
}
</style>
<style>
#aplayer.aplayer-fixed .aplayer-list:not(.aplayer-list-hide) { max-height:none!important; background:#fff; border-top:0; height:min(200px,42dvh); }
#aplayer.aplayer-fixed:not(.aplayer-narrow) .aplayer-list { display:block; }
#aplayer.aplayer-fixed .aplayer-icon.aplayer-icon-menu { display:inline-block!important; }
#aplayer .aplayer-list ol { max-height:min(200px,42dvh)!important; }
#aplayer:has(+ .picker .results) .aplayer-list ol { visibility:hidden; }
#aplayer .aplayer-list-hide { visibility:hidden; }
</style>
