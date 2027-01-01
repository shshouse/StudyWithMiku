export const resolveWorkerApiBase = (envObj = import.meta.env || {}) => {
  const explicit = String(envObj?.VITE_WORKER_API_URL || '').trim()
  if (explicit) return explicit.replace(/\/+$/, '')

  return String(envObj?.VITE_WS_URL || '')
    .trim()
    .replace(/^ws/, 'http')
    .replace(/\/ws\/?$/, '')
    .replace(/\/+$/, '')
}

export const WORKER_API_BASE = resolveWorkerApiBase()

export class WorkerHttpError extends Error {
  constructor(status, errorCode = '') {
    super(errorCode ? `HTTP ${status}: ${errorCode}` : `HTTP ${status}`)
    this.name = 'WorkerHttpError'
    this.status = status
    this.errorCode = errorCode
  }
}

export const fetchJsonWithTimeout = async (url, { timeoutMs = 10000, signal, cache, headers, fetchImpl = fetch } = {}) => {
  if (signal?.aborted) {
    const err = new Error('Aborted')
    err.name = 'AbortError'
    throw err
  }

  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => controller.abort()
  signal?.addEventListener('abort', onExternalAbort, { once: true })

  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      ...(headers ? { headers } : {}),
      ...(cache ? { cache } : {}),
    })
    if (!response.ok) {
      let code = ''
      try {
        const body = await response.json()
        code = typeof body?.error === 'string' ? body.error : ''
      } catch {}
      throw new WorkerHttpError(response.status, code)
    }
    return await response.json()
  } catch (err) {
    if (timedOut && err?.name === 'AbortError') {
      const timeoutErr = new Error('Request timed out')
      timeoutErr.name = 'TimeoutError'
      throw timeoutErr
    }
    throw err
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onExternalAbort)
  }
}
