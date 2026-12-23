import { normalizeStudyDate } from '../utils/studyStorage.js'
import { getDefaultPomodoroSettings } from '../utils/userSettings.js'

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

const clone = (value) => {
    if (value === undefined) return undefined
    return JSON.parse(JSON.stringify(value))
}

export function deepEqual(left, right) {
    if (Object.is(left, right)) return true
    if (Array.isArray(left) && Array.isArray(right)) {
        return left.length === right.length && left.every((value, index) => deepEqual(value, right[index]))
    }
    if (isObject(left) && isObject(right)) {
        const leftKeys = Object.keys(left)
        const rightKeys = Object.keys(right)
        return leftKeys.length === rightKeys.length &&
            leftKeys.every(key => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
    }
    return false
}

const mergeValue = (base, local, remote, preferRemote = false) => {
    if (deepEqual(local, base)) return clone(remote)
    if (deepEqual(remote, base)) return clone(local)
    if (isObject(local) && isObject(remote)) return mergeObject(base, local, remote, preferRemote)
    return clone(preferRemote ? remote : local)
}

const mergeObject = (base, local, remote, preferRemote = false) => {
    const baseObject = isObject(base) ? base : {}
    const localObject = isObject(local) ? local : {}
    const remoteObject = isObject(remote) ? remote : {}
    const keys = new Set([...Object.keys(localObject), ...Object.keys(remoteObject)])
    const result = {}

    for (const key of keys) {
        const inLocal = Object.hasOwn(localObject, key)
        const inRemote = Object.hasOwn(remoteObject, key)
        const baseValue = baseObject[key]
        const localValue = localObject[key]
        const remoteValue = remoteObject[key]

        if (!inLocal) {
            if (inRemote && !(Object.hasOwn(baseObject, key) && deepEqual(remoteValue, baseValue))) {
                result[key] = clone(remoteValue)
            }
            continue
        }

        if (!inRemote) {
            if (!(Object.hasOwn(baseObject, key) && deepEqual(localValue, baseValue))) {
                result[key] = clone(localValue)
            }
            continue
        }

        result[key] = mergeValue(baseValue, localValue, remoteValue, preferRemote)
    }

    return result
}

const numberOrNull = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null

const mergeStats = (base, local, remote) => {
    if (!isObject(remote)) return clone(local)
    if (!isObject(local)) return clone(remote)

    const result = mergeObject(base, local, remote)
    const baseStats = isObject(base) ? base : {}

    for (const key of ['totalStudyTime', 'totalPomodoros']) {
        const baseValue = numberOrNull(baseStats[key])
        const localValue = numberOrNull(local[key])
        const remoteValue = numberOrNull(remote[key])
        if (baseValue === null) {
            if (localValue !== null && remoteValue !== null) result[key] = Math.max(localValue, remoteValue)
        } else if (localValue !== null && remoteValue !== null) {
            result[key] = remoteValue + Math.max(0, localValue - baseValue)
        }
    }

    const localDate = normalizeStudyDate(local.lastDate)
    const remoteDate = normalizeStudyDate(remote.lastDate)
    const baseDate = normalizeStudyDate(baseStats.lastDate)
    const latestDate = localDate > remoteDate ? localDate : remoteDate
    if (latestDate) result.lastDate = latestDate

    for (const key of ['todayStudyTime', 'todayPomodoros']) {
        const localValue = numberOrNull(local[key])
        const remoteValue = numberOrNull(remote[key])
        if (localValue === null || remoteValue === null) continue

        if (localDate === remoteDate) {
            const baseValue = numberOrNull(baseStats[key])
            result[key] = isObject(base)
                ? remoteValue + Math.max(0, localValue - (baseDate === localDate ? (baseValue ?? 0) : 0))
                : Math.max(localValue, remoteValue)
        } else if (localDate > remoteDate) {
            result[key] = localValue
        } else {
            result[key] = remoteValue
        }
    }

    return result
}

const byId = (items) => {
    const result = new Map()
    if (Array.isArray(items)) {
        for (const item of items) {
            if (isObject(item) && (typeof item.id === 'string' || typeof item.id === 'number')) {
                result.set(item.id, item)
            }
        }
    }
    return result
}

const mergeTodos = (base, local, remote, preferRemote = false) => {
    if (!Array.isArray(remote)) return clone(local)
    if (!Array.isArray(local)) return clone(remote)

    const baseItems = byId(base)
    const localItems = byId(local)
    const remoteItems = byId(remote)
    const ids = [...localItems.keys(), ...remoteItems.keys()].filter((id, index, all) => all.indexOf(id) === index)
    const result = []

    for (const id of ids) {
        const baseItem = baseItems.get(id)
        const localItem = localItems.get(id)
        const remoteItem = remoteItems.get(id)

        if (localItem === undefined) {
            if (remoteItem !== undefined && !(baseItem !== undefined && deepEqual(remoteItem, baseItem))) {
                result.push(clone(remoteItem))
            }
            continue
        }

        if (remoteItem === undefined) {
            if (!(baseItem !== undefined && deepEqual(localItem, baseItem))) {
                result.push(clone(localItem))
            }
            continue
        }

        result.push(mergeValue(baseItem, localItem, remoteItem, preferRemote))
    }

    return result
}

const mergeSettings = (base, local, remote) => {
    const hasBase = base !== undefined && base !== null
    if (!hasBase && !isObject(remote)) {
        return isObject(local) ? clone(local) : {}
    }
    const effectiveBase = hasBase ? base : { ...getDefaultPomodoroSettings(), countdowns: [] }
    const preferRemote = !hasBase
    const result = mergeValue(effectiveBase, local, remote, preferRemote)
    const hasCountdownInput = hasBase
        ? (Array.isArray(local?.countdowns) || Array.isArray(remote?.countdowns))
        : ((Array.isArray(local?.countdowns) && local.countdowns.length > 0) || Array.isArray(remote?.countdowns))
    if (isObject(result) && hasCountdownInput) {
        result.countdowns = mergeTodos(
            hasBase ? base?.countdowns : undefined,
            local?.countdowns ?? [],
            remote?.countdowns ?? [],
            preferRemote,
        )
    }
    return result
}

export function mergeStudyData(base, local, remote) {
    return {
        stats: mergeStats(base?.stats, local?.stats, remote?.stats),
        todos: mergeTodos(base?.todos, local?.todos, remote?.todos),
        settings: mergeSettings(base?.settings, local?.settings, remote?.settings),
    }
}

export function mergeCalendarData(base, local, remote) {
    const dailyLog = {}
    const dates = new Set([...Object.keys(local?.dailyLog ?? {}), ...Object.keys(remote?.dailyLog ?? {})])
    for (const date of dates) {
        const localLog = local?.dailyLog?.[date] ?? {}
        const remoteLog = remote?.dailyLog?.[date] ?? {}
        const baseLog = base?.dailyLog?.[date]
        const entry = {}
        for (const key of ['studyTime', 'pomodoros']) {
            const l = numberOrNull(localLog[key]) ?? 0
            const r = numberOrNull(remoteLog[key]) ?? 0
            const b = base ? (numberOrNull(baseLog?.[key]) ?? 0) : null
            entry[key] = b === null ? Math.max(l, r) : r + Math.max(0, l - b)
        }
        if (entry.studyTime > 0 || entry.pomodoros > 0) {
            dailyLog[date] = entry
        }
    }
    const plans = {}
    const planDates = new Set([...Object.keys(local?.plans ?? {}), ...Object.keys(remote?.plans ?? {})])
    for (const date of planDates) {
        const mergedPlans = mergeTodos(base?.plans?.[date], local?.plans?.[date] ?? [], remote?.plans?.[date] ?? [])
        if (mergedPlans.length > 0) {
            plans[date] = mergedPlans
        }
    }
    return { dailyLog, plans }
}

const normalizeCalendarDay = (calendar, date) => {
    const log = calendar?.dailyLog?.[date]
    const studyTime = Number(log?.studyTime) || 0
    const pomodoros = Number(log?.pomodoros) || 0
    const plans = Array.isArray(calendar?.plans?.[date]) ? calendar.plans[date] : []
    return { studyTime, pomodoros, plans }
}

const isEmptyCalendarDay = (day) =>
    day.studyTime === 0 && day.pomodoros === 0 && day.plans.length === 0

export function diffCalendarData(base, next) {
    const nextDates = new Set([
        ...Object.keys(next?.dailyLog || {}),
        ...Object.keys(next?.plans || {}),
    ])
    const baseDates = new Set([
        ...Object.keys(base?.dailyLog || {}),
        ...Object.keys(base?.plans || {}),
    ])
    const allDates = new Set([...baseDates, ...nextDates])

    const dailyLog = {}
    const plans = {}
    const deleteDates = []

    for (const date of allDates) {
        const nextDay = normalizeCalendarDay(next, date)
        if (!base) {
            if (isEmptyCalendarDay(nextDay)) continue
            if (nextDay.studyTime > 0 || nextDay.pomodoros > 0) {
                dailyLog[date] = { studyTime: nextDay.studyTime, pomodoros: nextDay.pomodoros }
            }
            if (nextDay.plans.length > 0) {
                plans[date] = clone(nextDay.plans)
            }
            continue
        }

        const prevDay = normalizeCalendarDay(base, date)
        if (deepEqual(prevDay, nextDay)) continue

        if (isEmptyCalendarDay(nextDay)) {
            if (!isEmptyCalendarDay(prevDay)) deleteDates.push(date)
            continue
        }

        dailyLog[date] = { studyTime: nextDay.studyTime, pomodoros: nextDay.pomodoros }
        plans[date] = clone(nextDay.plans)
    }

    const hasChanges = Object.keys(dailyLog).length > 0
        || Object.keys(plans).length > 0
        || deleteDates.length > 0

    return {
        hasChanges,
        payload: {
            ...(Object.keys(dailyLog).length > 0 ? { dailyLog } : {}),
            ...(Object.keys(plans).length > 0 ? { plans } : {}),
            ...(deleteDates.length > 0 ? { deleteDates } : {}),
        },
    }
}
