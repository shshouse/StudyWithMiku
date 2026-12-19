import { ref, watch, getCurrentScope, onScopeDispose } from 'vue'
import { useStudyAuth } from './useStudyAuth.js'
import { createStudySyncClient } from './studySyncClient.js'

const syncStatus = ref('idle')
const lastSyncTime = ref(null)

export function useStudySync({ onDataMerged, onCalendarMerged } = {}) {
  const auth = useStudyAuth()
  const client = createStudySyncClient({
    auth,
    api: import.meta.env.VITE_MIKUMOD_API_URL,
    onDataMerged,
    onCalendarMerged,
    syncStatus,
    lastSyncTime,
  })
  // Invalidate in-flight requests immediately, including A -> B -> A switches.
  const stop = watch([auth.userId, auth.isLoggedIn], () => client.selectUser(), { flush: 'sync' })
  if (getCurrentScope()) onScopeDispose(stop)
  return client
}
