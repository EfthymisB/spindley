import React from 'react'
import './AvatarUpload.css'

function Avatar ({ avatarUrl, username, size = 'small', className = '' }) {
  const sizeClass = size === 'large' ? 'user-avatar-large' : 'user-avatar-small'

  // Get API base URL
  const isDevelopment = window.location.hostname === 'localhost'
  const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''

  if (!avatarUrl) {
    return (
      <div className={`user-avatar-placeholder-${size} ${className}`}>
        {username?.[0]?.toUpperCase() || '?'}
      </div>
    )
  }

  const displayAvatarUrl = `${apiBaseUrl}${avatarUrl}`
  return (
    <img
      src={displayAvatarUrl}
      alt={username || 'User avatar'}
      className={`${sizeClass} ${className}`}
      onError={e => {
        e.target.style.display = 'none'
        const placeholder = document.createElement('div')
        placeholder.className = `user-avatar-placeholder-${size} ${className}`
        placeholder.textContent = username?.[0]?.toUpperCase() || '?'
        e.target.parentNode.insertBefore(placeholder, e.target)
      }}
    />
  )
}

export default Avatar
