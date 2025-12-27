import React, { useState } from 'react'
import { X, Download } from 'lucide-react'
import './MediaUpload.css'

function MediaDisplay ({
  mediaUrl,
  mediaType,
  thumbnailUrl,
  width,
  height,
  filename,
  isReply = false
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false)

  const isExternalUrl =
    mediaUrl?.startsWith('http://') || mediaUrl?.startsWith('https://')

  const isDevelopment = window.location.hostname === 'localhost'
  const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''

  const fullMediaUrl = isExternalUrl ? mediaUrl : `${apiBaseUrl}${mediaUrl}`
  const fullThumbnailUrl = thumbnailUrl
    ? thumbnailUrl.startsWith('http://') || thumbnailUrl.startsWith('https://')
      ? thumbnailUrl
      : `${apiBaseUrl}${thumbnailUrl}`
    : fullMediaUrl

  const formatFileSize = bytes => {
    if (!bytes) return ''
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  const handleDownload = () => {
    if (!isExternalUrl) {
      const link = document.createElement('a')
      link.href = fullMediaUrl
      link.download = filename || 'download'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } else {
      // For external URLs, open in new tab
      window.open(fullMediaUrl, '_blank')
    }
  }

  if (mediaType === 'image' || mediaType === 'gif') {
    return (
      <>
        <div
          className={`media-message ${isReply ? 'reply' : ''}`}
          {...(!isReply && { onClick: () => setLightboxOpen(true) })}
        >
          <img src={fullThumbnailUrl} alt='Image' />
        </div>

        {lightboxOpen && (
          <div className='lightbox' onClick={() => setLightboxOpen(false)}>
            <div
              className='lightbox-content'
              onClick={e => e.stopPropagation()}
            >
              <button
                className='lightbox-close'
                onClick={() => setLightboxOpen(false)}
              >
                <X size={24} />
              </button>
              <button className='lightbox-download' onClick={handleDownload}>
                <Download size={20} />
              </button>
              <img src={fullMediaUrl} alt='Full size' />
            </div>
          </div>
        )}
      </>
    )
  }

  if (mediaType === 'video') {
    return (
      <div className='media-message'>
        <video src={fullMediaUrl} controls />
      </div>
    )
  }

  return null
}

export default MediaDisplay
