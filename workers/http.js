export const PLAYLIST_ID_PATTERN = /^\d{1,20}$/
export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

export const getAllowedOrigins = (env = {}) => {
  const configured = String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)

  return Array.from(new Set([
    'https://study.mikumod.com',
    ...configured,
  ]))
}

export const isOriginAllowed = (origin, env = {}) => !!origin && getAllowedOrigins(env).includes(origin)

export const getCorsHeaders = (origin, env = {}) => {
  if (!isOriginAllowed(origin, env)) return {}

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Cache-Control, Pragma',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin, Authorization, Access-Control-Request-Method, Access-Control-Request-Headers',
  }
}

export const withCors = (response, origin, env = {}) => {
  const headers = new Headers(response.headers)
  for (const [key, value] of Object.entries(getCorsHeaders(origin, env))) {
    headers.set(key, value)
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export const jsonResponse = (data, init = {}) => {
  const headers = new Headers(init.headers || {})
  headers.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(JSON.stringify(data), {
    ...init,
    headers,
  })
}
