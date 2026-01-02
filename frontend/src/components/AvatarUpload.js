import React, { useRef } from 'react'
import { Camera } from 'lucide-react'
import './AvatarUpload.css'

function AvatarUpload ({ currentAvatarUrl, username, onUpload, setToast }) {
  const fileInputRef = useRef(null)

  const handleFileSelect = async e => {
    const file = e.target.files[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      setToast({
        message: 'Please select an image file',
        type: 'warning'
      })

      return
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      setToast({
        message: 'Image must be less than 5MB',
        type: 'warning'
      })

      return
    }

    try {
      await onUpload(file)
    } catch (err) {
      console.error('Failed to upload avatar:', err)

      setToast({
        message: 'Failed to upload avatar',
        type: 'error'
      })
    }

    // Reset input
    e.target.value = ''
  }

  // Determine which avatar to display
  const isDevelopment = window.location.hostname === 'localhost'
  const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''

  return (
    <div className='avatar-upload-container'>
      <div
        className='avatar-preview'
        onClick={() => fileInputRef.current?.click()}
      >
        {currentAvatarUrl ? (
          <img
            src={`${apiBaseUrl}${currentAvatarUrl}`}
            alt={username || 'User avatar'}
            className='avatar-image'
            onError={e => {
              // Fallback to first letter if image fails to load
              e.target.style.display = 'none'
              const placeholder = document.createElement('div')
              placeholder.className = 'avatar-placeholder'
              placeholder.textContent = username?.[0]?.toUpperCase() || '?'
              e.target.parentNode.insertBefore(placeholder, e.target)
            }}
          />
        ) : (
          <div className='avatar-placeholder'>
            {username?.[0]?.toUpperCase() || '?'}
          </div>
        )}
        <div className='avatar-overlay'>
          <Camera size={20} />
          <span>{currentAvatarUrl ? 'Change' : 'Upload'}</span>
        </div>
      </div>
      <input
        ref={fileInputRef}
        type='file'
        accept='image/*'
        onChange={handleFileSelect}
        style={{ display: 'none' }}
      />
    </div>
  )
}

export default AvatarUpload
