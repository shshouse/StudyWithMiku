// AbortSignal.timeout() is still missing on older Android WebViews and iOS
// Safari < 16, which are common on study tablets. AbortController has been
// available for much longer, so keep a small compatibility wrapper instead of
// letting calendar/quote requests throw before fetch() runs.
export function fetchWithTimeout(input, init = {}, timeoutMs = 8000, fetchImpl = (...args) => fetch(...args)) {
  const controller = new AbortController()
  const externalSignal = init.signal
  const forwardAbort = () => controller.abort(externalSignal.reason)

  if (externalSignal?.aborted) controller.abort(externalSignal.reason)
  else externalSignal?.addEventListener('abort', forwardAbort, { once: true })

  const timer = setTimeout(() => {
    controller.abort(new DOMException('Timed out', 'TimeoutError'))
  }, timeoutMs)

  return Promise.resolve()
    .then(() => fetchImpl(input, { ...init, signal: controller.signal }))
    .finally(() => {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', forwardAbort)
    })
}
