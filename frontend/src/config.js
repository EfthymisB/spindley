/**
 * Central Configuration
 *
 * Handles environment detection and API/Socket URLs for all components.
 */

/**
 * Detect if we're in development mode
 * Development = localhost OR local network IP (192.168.x.x, 10.x.x.x)
 */
export const isDevelopment = () => {
  const hostname = window.location.hostname
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.startsWith('192.168.') ||
    hostname.startsWith('10.') ||
    hostname.startsWith('172.') ||
    hostname === 'efthymios.local'
  )
}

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

  // If it's already a full URL, return as-is
  if (
    relativePath.startsWith('http://') ||
    relativePath.startsWith('https://')
  ) {
    return relativePath
  }

  // Otherwise, prepend the media base URL
  const baseUrl = getMediaUrl()
  const path = relativePath.startsWith('/') ? relativePath : `/${relativePath}`
  return `${baseUrl}${path}`
}
