/**
 * Central Configuration
 *
 * Handles environment detection and API/Socket URLs for all components.
 */

export const isDevelopment = () => import.meta.env.DEV

/**
 * Get the base API URL
 * Development: http://{current-host}:8000/api
 * Production: /api (relative, handled by reverse proxy)
 */
export const getApiUrl = () => {
  if (isDevelopment()) {
    const hostname = window.location.hostname
    return `http://${hostname}:8000/api`
  }
  return '/api'
}

/**
 * Get the Socket.IO URL
 * Development: http://{current-host}:8000
 * Production: Current origin (includes protocol and port)
 */
export const getSocketUrl = () => {
  if (isDevelopment()) {
    const hostname = window.location.hostname
    return `http://${hostname}:8000`
  }
  return window.location.origin
}

/**
 * Get the media base URL (for serving uploaded files)
 * Development: http://{current-host}:8000
 * Production: Current origin
 */
export const getMediaUrl = () => {
  if (isDevelopment()) {
    const hostname = window.location.hostname
    return `http://${hostname}:8000`
  }
  return window.location.origin
}

/**
 * Get full media URL from a relative path
 * @param {string} relativePath - Path like '/uploads/avatars/123.jpg'
 * @returns {string} Full URL
 */
export const getFullMediaUrl = relativePath => {
  if (!relativePath) return null

  try {
    const url = new URL(relativePath, getMediaUrl())
    if (url.origin === getMediaUrl()) return url.href
    if (import.meta.env.GIPHY_API_KEY && /^https:\/\/media[0-9]*\.giphy\.com\//.test(url.href)) return url.href
  } catch {}
  return null
}

export const iceServers = (import.meta.env.VITE_STUN_URLS || '').split(',')
  .map(url => url.trim())
  .filter(url => /^stun:[a-z0-9.-]+(:[0-9]{1,5})?$/i.test(url))
  .map(urls => ({ urls }))

export const REPOSITORY = 'https://github.com/EfthymisB/spindley'
