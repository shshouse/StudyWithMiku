import { ref, watch, nextTick } from 'vue'
import { isRecord, readStoredString, writeStoredString, readStoredJson, writeStoredJson, removeStoredItem } from '../utils/storage.js'
import { getDefaultPomodoroSettings } from '../utils/userSettings.js'
import { mergeStudyData, mergeCalendarData } from './studyDataMerge.js'

const OWNER_KEY = 'study_data_owner_id'
const UNOWNED_BACKUP_KEY = 'study_unowned_mismatch_backup_v1'
const stashKey = uid => `study_user_stash_v1:${encodeURIComponent(uid)}`
const clone = value => JSON.parse(JSON.stringify(value))
const hasProgress = snap => (snap.stats?.totalStudyTime || 0) > 0
  || (snap.stats?.totalPomodoros || 0) > 0
  || (Array.isArray(snap.todos) && snap.todos.length > 0)

export function createStudyWorkspace({
  auth,
  sync,
  getTokenUserId = () => '',
  getSnapshot,
  applyData,
  applyCalendar,
  clearWorkspaceState,
  pauseActiveTimer = () => {},
  onAutoMerged = () => {},
  isApplyingRemote = () => false,
  storage = undefined,
  debounceMs = 2000,
}) {
  const accountDataReady = ref(true)
  const memoryStashes = new Map()
  let activeMemoryOwner = ''
  let unownedInMemory = false
  let pendingSync = false
  let pushTimeout = null
  let accountLoad = 0
  let inFlightOwner = ''
  let inFlightPromise = null

  const getCurrentStudyUserId = () => auth.userId.value || getTokenUserId(auth.token.value)
  const getLocalOwner = () => unownedInMemory ? '' : (readStoredString(OWNER_KEY, '', storage) || activeMemoryOwner)
  const isMismatch = () => {
    const uid = getCurrentStudyUserId()
    const localOwner = getLocalOwner()
    return auth.tokenUserChanged.value || (Boolean(uid && localOwner) && uid !== localOwner)
  }

  const markLocalStudyOwner = () => {
    const uid = getCurrentStudyUserId()
    if (!uid) return false
    unownedInMemory = false
    activeMemoryOwner = uid
    return writeStoredString(OWNER_KEY, uid, storage)
  }

  const markOwnerIfReady = () => {
    if (auth.isLoggedIn.value && accountDataReady.value && !isMismatch()) markLocalStudyOwner()
  }

  const stashUser = targetOwner => {
    if (!targetOwner) return false
    const snapshot = clone(getSnapshot())
    memoryStashes.set(targetOwner, snapshot)
    return writeStoredJson(stashKey(targetOwner), snapshot, storage)
  }

  const readStash = targetOwner => {
    if (!targetOwner) return null
    if (memoryStashes.has(targetOwner)) return clone(memoryStashes.get(targetOwner))
    return readStoredJson(stashKey(targetOwner), null, isRecord, storage)
  }

  const clearStash = targetOwner => {
    if (!targetOwner) return
    memoryStashes.delete(targetOwner)
    removeStoredItem(stashKey(targetOwner), storage)
  }

  const clearActiveWorkspace = ({ clearStorage = true } = {}) => {
    activeMemoryOwner = ''
    unownedInMemory = !clearStorage
    if (clearStorage) removeStoredItem(OWNER_KEY, storage)
    clearWorkspaceState({ persist: clearStorage })
  }

  const restoreStash = (targetOwner, stash, mergeGuest) => {
    const guest = mergeGuest ? clone(getSnapshot()) : null
    const zeroBase = guest && {
      stats: { totalStudyTime: 0, totalPomodoros: 0, todayStudyTime: 0, todayPomodoros: 0, lastDate: guest.stats?.lastDate || '' },
      todos: [],
      settings: { ...getDefaultPomodoroSettings(), countdowns: [] },
    }
    unownedInMemory = false
    applyData(guest ? mergeStudyData(zeroBase, guest, stash) : stash, { markOwner: false })
    applyCalendar(
      guest ? mergeCalendarData({ dailyLog: {}, plans: {} }, guest.calendar, stash.calendar) : (stash.calendar ?? { dailyLog: {}, plans: {} }),
      { persist: true },
    )
    if (targetOwner) {
      activeMemoryOwner = targetOwner
      if (writeStoredString(OWNER_KEY, targetOwner, storage)) clearStash(targetOwner)
    }
  }

  const cancelPending = () => {
    accountLoad++
    inFlightPromise = null
    inFlightOwner = ''
    pendingSync = false
    if (pushTimeout) {
      clearTimeout(pushTimeout)
      pushTimeout = null
    }
  }

  const triggerSync = () => {
    if (!auth.isLoggedIn.value || isApplyingRemote()) return
    if (!accountDataReady.value) {
      pendingSync = true
      return
    }
    if (isMismatch()) return
    pendingSync = false
    if (pushTimeout) clearTimeout(pushTimeout)
    const owner = getCurrentStudyUserId()
    pushTimeout = setTimeout(() => {
      if (!accountDataReady.value || owner !== getCurrentStudyUserId()) return
      const snap = getSnapshot()
      sync.pushAll(snap.stats, snap.todos, snap.settings, snap.calendar)
    }, debounceMs)
  }

  const loadAccountData = () => {
    if (!auth.isLoggedIn.value || auth.isTokenExpired()) return Promise.resolve()
    const owner = getCurrentStudyUserId()
    if (inFlightPromise && inFlightOwner === owner && !isMismatch()) return inFlightPromise

    const request = ++accountLoad
    inFlightOwner = owner
    const stillCurrent = () => request === accountLoad && owner === getCurrentStudyUserId() && auth.isLoggedIn.value

    const task = (async () => {
      try {
        accountDataReady.value = false
        for (const [uid, snap] of memoryStashes) writeStoredJson(stashKey(uid), snap, storage)
        if (isMismatch()) {
          if (pushTimeout) { clearTimeout(pushTimeout); pushTimeout = null }
          pauseActiveTimer()
          const prevOwner = getLocalOwner() || auth.previousTokenUserId?.value || ''
          let persisted = true
          if (prevOwner && prevOwner !== owner) {
            persisted = stashUser(prevOwner)
          } else if (!prevOwner) {
            const snap = getSnapshot()
            if (hasProgress(snap)) persisted = writeStoredJson(UNOWNED_BACKUP_KEY, clone(snap), storage)
          }
          clearActiveWorkspace({ clearStorage: persisted })
          auth.clearTokenUserChanged()
        }

        const localOwner = getLocalOwner()
        const stash = readStash(owner)
        if (stash) restoreStash(owner, stash, !localOwner)
        else if (!localOwner) sync.resetBaseline?.()

        const snap = getSnapshot()
        const { autoMerged, applyRemote } = await sync.syncOnLogin(snap.stats, snap.todos, snap.settings)
        if (!stillCurrent()) return
        if (applyRemote) applyData(applyRemote, { markOwner: false })
        if (autoMerged) onAutoMerged()

        const mergedCal = await sync.syncCalendar(getSnapshot().calendar)
        if (!stillCurrent()) return
        applyCalendar(mergedCal, { persist: true })

        markLocalStudyOwner()
        clearStash(owner)
        auth.clearTokenUserChanged()
        accountDataReady.value = true
        await nextTick()
        if (pendingSync && stillCurrent() && accountDataReady.value) {
          pendingSync = false
          triggerSync()
        }
      } catch (error) {
        console.error('Study sync skipped:', error)
      } finally {
        if (inFlightPromise === task) {
          inFlightPromise = null
          inFlightOwner = ''
        }
      }
    })()

    inFlightPromise = task
    return task
  }

  const manualSync = async () => {
    if (!auth.isLoggedIn.value || isApplyingRemote()) return
    if (!accountDataReady.value || isMismatch()) {
      await loadAccountData()
      return
    }
    const snap = getSnapshot()
    await sync.pushAll(snap.stats, snap.todos, snap.settings, snap.calendar)
  }

  const handleLogout = async () => {
    cancelPending()
    pauseActiveTimer()
    const prevOwner = getLocalOwner()
    accountDataReady.value = false
    if (prevOwner) {
      const persisted = stashUser(prevOwner)
      clearActiveWorkspace({ clearStorage: persisted })
    }
    await auth.logout()
  }

  const stopWatch = watch(auth.userId, () => {
    if (auth.isLoggedIn.value) loadAccountData()
    else {
      cancelPending()
      accountDataReady.value = false
    }
  }, { flush: 'sync' })

  return {
    accountDataReady,
    getCurrentStudyUserId,
    markLocalStudyOwner,
    markOwnerIfReady,
    triggerSync,
    manualSync,
    loadAccountData,
    handleLogout,
    dispose: () => { stopWatch(); cancelPending() },
  }
}
