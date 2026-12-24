import React from 'react'
import './AvatarUpload.css'
import { getFullMediaUrl } from '../config'
import { useName } from '../utils/people'

function Avatar ({ avatarUrl, username, size = 'small', className = '' }) {
  const sizeClass = `user-avatar-${size}`
  const name = useName()(username)

  if (!avatarUrl) {
    return (
      <div className={`user-avatar-placeholder-${size} ${className}`}>
        {name?.[0]?.toUpperCase() || '?'}
      </div>
    )
  }

  const displayAvatarUrl = getFullMediaUrl(avatarUrl)
  return (
    <img
      src={displayAvatarUrl}
      alt={name || 'User avatar'}
      className={`${sizeClass} ${className}`}
      onError={e => {
        e.target.style.display = 'none'
        const placeholder = document.createElement('div')
        placeholder.className = `user-avatar-placeholder-${size} ${className}`
        placeholder.textContent = name?.[0]?.toUpperCase() || '?'
        e.target.parentNode.insertBefore(placeholder, e.target)
      }}
    />
  )
}

export default Avatar
