import { ref } from 'vue'
import { useStudyAuth } from './useStudyAuth.js'
import { deepEqual, diffCalendarData, mergeStudyData } from './studyDataMerge.js'

const MIKUMOD_API = import.meta.env.VITE_MIKUMOD_API_URL

const syncStatus = ref('idle')
const lastSyncTime = ref(null)

const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))

const isRevision = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function useStudySync({ onDataMerged } = {}) {
    const { userId, isLoggedIn, getAuthHeaders, markSessionExpired } = useStudyAuth()

    let syncUserId = ''
    let baseline = null
    let calendarBaseline = null
    let dataQueue = Promise.resolve()
    let calendarQueue = Promise.resolve()

    const getNoStoreHeaders = () => ({
        ...getAuthHeaders(),
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
    })

    const ensureUserState = () => {
        const currentUserId = userId.value
        if (syncUserId === currentUserId) return currentUserId
        syncUserId = currentUserId
        baseline = null
        calendarBaseline = null
        dataQueue = Promise.resolve()
        calendarQueue = Promise.resolve()
        return currentUserId
    }

    // 老接口没有 revision 字段，此时按旧协议整份写入，不做冲突合并
    const readSnapshot = (data) => {
        if (!data) return null
        return {
            stats: data.stats ?? {},
            todos: Array.isArray(data.todos) ? data.todos : [],
            settings: data.settings ?? {},
            revision: isRevision(data.revision) ? data.revision : null,
            updated_at: data.updated_at,
        }
    }

    const requireRevisionSnapshot = (data, message) => {
        const snapshot = readSnapshot(data)
        if (!snapshot || !isRevision(snapshot.revision)) throw new Error(message)
        return snapshot
    }

    const fetchRemoteData = async () => {
        if (!isLoggedIn.value) return null
        const currentUserId = ensureUserState()

        try {
            const res = await fetch(`${MIKUMOD_API}/api/study/data`, {
                headers: getNoStoreHeaders(),
                cache: 'no-store',
            })

            if (res.status === 401) {
                markSessionExpired()
                throw new Error('登录状态已失效')
            }
            if (!res.ok) throw new Error(`远端数据读取失败: ${res.status}`)

            const result = await res.json()
            const data = readSnapshot(result.data)
            if (syncUserId === currentUserId) {
                baseline = { data: data ? clone(data) : null, revision: data ? data.revision : null }
            }
            return data
        } catch (error) {
            console.error('Fetch remote data error:', error)
            throw error
        }
    }

    const saveWithRevision = async (initialSnapshot, headers, currentUserId, initialBase) => {
        let snapshot = clone(initialSnapshot)
        let base = initialBase
        let revision = base?.revision ?? 0

        for (let attempt = 0; attempt < 3; attempt++) {
            const res = await fetch(`${MIKUMOD_API}/api/study/data`, {
                method: 'PUT',
                headers,
                cache: 'no-store',
                body: JSON.stringify({ ...snapshot, expectedRevision: revision }),
            })

            if (res.status === 401) {
                markSessionExpired()
                throw new Error('登录状态已失效')
            }

            if (res.status === 409) {
                const conflict = await res.json().catch(() => null)
                const remote = requireRevisionSnapshot(conflict?.data, '同步冲突缺少远端数据')

                snapshot = mergeStudyData(base?.data, snapshot, remote)
                if (onDataMerged) onDataMerged(clone(snapshot))
                base = remote
                revision = remote.revision
                if (syncUserId === currentUserId) {
                    baseline = { data: clone(remote), revision: remote.revision }
                }
                continue
            }

            if (!res.ok) throw new Error(`远端数据保存失败: ${res.status}`)

            const result = await res.json()
            const saved = requireRevisionSnapshot(result.data, '远端数据保存结果异常')
            if (saved.revision <= revision) throw new Error('远端数据保存结果异常')
            if (syncUserId === currentUserId) {
                baseline = { data: clone(saved), revision: saved.revision }
            }
            return true
        }

        throw new Error('同步冲突重试次数过多')
    }

    const saveLegacy = async (snapshot, headers, currentUserId) => {
        const res = await fetch(`${MIKUMOD_API}/api/study/data`, {
            method: 'PUT',
            headers,
            cache: 'no-store',
            body: JSON.stringify(snapshot),
        })

        if (res.status === 401) {
            markSessionExpired()
            throw new Error('登录状态已失效')
        }
        if (res.status === 400 && snapshot.stats && (snapshot.todos !== undefined || snapshot.settings !== undefined)) {
            await fetch(`${MIKUMOD_API}/api/study/data`, {
                method: 'PUT',
                headers,
                cache: 'no-store',
                body: JSON.stringify({
                    ...(snapshot.todos !== undefined ? { todos: snapshot.todos } : {}),
                    ...(snapshot.settings !== undefined ? { settings: snapshot.settings } : {}),
                }),
            }).catch(() => null)
            throw new Error('远端学习时长校验未通过')
        }
        if (!res.ok) throw new Error(`远端数据保存失败: ${res.status}`)

        const result = await res.json().catch(() => null)
        const saved = readSnapshot(result?.data)
        if (saved && syncUserId === currentUserId) {
            baseline = { data: clone(saved), revision: saved.revision }
        }
        return true
    }

    const pushData = (stats, todos, settings) => {
        if (!isLoggedIn.value) return Promise.resolve(false)
        const currentUserId = ensureUserState()
        if (!baseline) {
            syncStatus.value = 'error'
            return Promise.resolve(false)
        }

        const snapshot = {
            stats: clone(stats),
            todos: clone(todos),
            settings: clone(settings),
        }
        const headers = getNoStoreHeaders()

        const run = async () => {
            if (syncUserId !== currentUserId || !isLoggedIn.value || !baseline) {
                return false
            }
            try {
                syncStatus.value = 'syncing'
                const base = clone(baseline)
                const saved = base.revision === null
                    ? await saveLegacy(snapshot, headers, currentUserId)
                    : await saveWithRevision(snapshot, headers, currentUserId, base)
                syncStatus.value = saved ? 'done' : 'error'
                if (saved) lastSyncTime.value = new Date()
                return saved
            } catch (error) {
                console.error('Push data error:', error)
                syncStatus.value = 'error'
                return false
            }
        }

        dataQueue = dataQueue.then(run, run)
        return dataQueue
    }

    const fetchCalendar = async () => {
        if (!isLoggedIn.value) return null
        const currentUserId = ensureUserState()

        try {
            const res = await fetch(`${MIKUMOD_API}/api/study/calendar`, {
                headers: getNoStoreHeaders(),
                cache: 'no-store',
            })

            if (res.status === 401) {
                markSessionExpired()
                throw new Error('登录状态已失效')
            }
            if (!res.ok) throw new Error(`日历读取失败: ${res.status}`)

            const result = await res.json()
            const calendarData = result.data ?? { dailyLog: {}, plans: {} }
            if (syncUserId === currentUserId) {
                calendarBaseline = clone(calendarData)
            }
            return calendarData
        } catch (error) {
            console.error('Fetch calendar error:', error)
            throw error
        }
    }

    const pushCalendar = (dailyLog, plans) => {
        if (!isLoggedIn.value) return Promise.resolve(false)
        const currentUserId = ensureUserState()
        const snapshot = clone({ dailyLog: dailyLog || {}, plans: plans || {} })
        const headers = getNoStoreHeaders()

        const run = async () => {
            if (syncUserId !== currentUserId || !isLoggedIn.value) {
                return false
            }
            const { hasChanges, payload } = diffCalendarData(calendarBaseline, snapshot)
            if (!hasChanges) {
                return true
            }
            try {
                const res = await fetch(`${MIKUMOD_API}/api/study/calendar`, {
                    method: 'PUT',
                    headers,
                    cache: 'no-store',
                    body: JSON.stringify(payload),
                })

                if (res.status === 401) {
                    markSessionExpired()
                    return false
                }
                if (!res.ok) throw new Error(`日历保存失败: ${res.status}`)
                if (syncUserId === currentUserId) {
                    calendarBaseline = snapshot
                }
                return true
            } catch (error) {
                console.error('Push calendar error:', error)
                return false
            }
        }

        calendarQueue = calendarQueue.then(run, run)
        return calendarQueue
    }

    const pushAll = async (stats, todos, settings, calendarData) => {
        if (!isLoggedIn.value) return false

        syncStatus.value = 'syncing'
        try {
            const [dataOk, calOk] = await Promise.all([
                pushData(stats, todos, settings),
                calendarData ? pushCalendar(calendarData.dailyLog, calendarData.plans) : Promise.resolve(true),
            ])

            syncStatus.value = (dataOk && calOk) ? 'done' : 'error'
            if (dataOk && calOk) lastSyncTime.value = new Date()
            return dataOk && calOk
        } catch (error) {
            console.error('Push all error:', error)
            syncStatus.value = 'error'
            return false
        }
    }

    const syncOnLogin = async (localStats, localTodos, localSettings) => {
        const remoteData = await fetchRemoteData()

        if (!remoteData) {
            await pushData(localStats, localTodos, localSettings)
            return { autoMerged: false }
        }

        const remoteStats = remoteData.stats || {}
        const remoteTodos = Array.isArray(remoteData.todos) ? remoteData.todos : []
        const localHasData = localStats.totalStudyTime > 0 || localStats.totalPomodoros > 0 || (Array.isArray(localTodos) && localTodos.length > 0)
        const remoteHasData = remoteStats.totalStudyTime > 0 || remoteStats.totalPomodoros > 0 || remoteTodos.length > 0

        if (!localHasData && !remoteHasData) {
            return { autoMerged: false }
        }

        if (localHasData && !remoteHasData) {
            const ok = await pushData(localStats, localTodos, localSettings)
            if (!ok) {
                return { autoMerged: true, applyRemote: remoteData }
            }
            return { autoMerged: false }
        }

        if (!localHasData && remoteHasData) {
            return { autoMerged: true, applyRemote: remoteData }
        }

        const localSnapshot = {
            stats: localStats,
            todos: localTodos,
            settings: localSettings,
        }
        const merged = mergeStudyData(undefined, localSnapshot, remoteData)
        const changed = !deepEqual(
            { stats: merged.stats, todos: merged.todos, settings: merged.settings },
            { stats: remoteData.stats, todos: remoteData.todos, settings: remoteData.settings },
        )
        if (changed) {
            const ok = await pushData(merged.stats, merged.todos, merged.settings)
            if (!ok) {
                return { autoMerged: true, applyRemote: { ...merged, stats: remoteData.stats } }
            }
        }
        return { autoMerged: true, applyRemote: merged }
    }

    return {
        syncStatus,
        lastSyncTime,
        fetchRemoteData,
        pushData,
        pushCalendar,
        fetchCalendar,
        pushAll,
        syncOnLogin,
    }
}
