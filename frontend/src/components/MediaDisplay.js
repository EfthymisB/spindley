import React, { useState, useEffect } from 'react'
import { X, Download } from 'lucide-react'
import './MediaUpload.css'
import cryptoService from '../services/crypto'

function MediaDisplay ({
  mediaUrl,
  mediaType,
  thumbnailUrl,
  width,
  height,
  filename,
  isReply = false,
  roomName
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [decryptedMediaUrl, setDecryptedMediaUrl] = useState(null)
  const [decryptedThumbnailUrl, setDecryptedThumbnailUrl] = useState(null)
  const [isDecrypting, setIsDecrypting] = useState(false)

  const isExternalUrl =
    mediaUrl?.startsWith('http://') || mediaUrl?.startsWith('https://')

  // Decrypt media on mount
  useEffect(() => {
    const decryptMedia = async () => {
      // Skip if external URL (GIFs from Giphy) or reply preview
      if (isExternalUrl || !roomName) return

      setIsDecrypting(true)
      try {
        const isDevelopment = window.location.hostname === 'localhost'
        const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''

        // Decrypt main media
        if (mediaUrl) {
          const fullMediaUrl = `${apiBaseUrl}${mediaUrl}`
          const response = await fetch(fullMediaUrl)
          const encryptedBlob = await response.blob()

          const mimeType =
            mediaType === 'image'
              ? 'image/jpeg'
              : mediaType === 'video'
              ? 'video/mp4'
              : 'application/octet-stream'

          // Decrypt using room key
          const decryptedBlob = await cryptoService.decryptBlob(
            encryptedBlob,
            roomName,
            mimeType
          )
          const url = URL.createObjectURL(decryptedBlob)
          setDecryptedMediaUrl(url)
        }

        // Decrypt thumbnail if exists
        if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
          const fullThumbnailUrl = `${apiBaseUrl}${thumbnailUrl}`
          const response = await fetch(fullThumbnailUrl)
          const encryptedBlob = await response.blob()

          const decryptedBlob = await cryptoService.decryptBlob(
            encryptedBlob,
            roomName,
            'image/jpeg'
          )
          const url = URL.createObjectURL(decryptedBlob)
          setDecryptedThumbnailUrl(url)
        }
      } catch (error) {
        console.error('Failed to decrypt media:', error)
      } finally {
        setIsDecrypting(false)
      }
    }

    decryptMedia()

    // Cleanup object URLs on unmount
    return () => {
      if (decryptedMediaUrl) URL.revokeObjectURL(decryptedMediaUrl)
      if (decryptedThumbnailUrl) URL.revokeObjectURL(decryptedThumbnailUrl)
    }
  }, [mediaUrl, thumbnailUrl, roomName, isExternalUrl, isReply, mediaType])

  const isDevelopment = window.location.hostname === 'localhost'
  const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''

  // Use decrypted URLs if available, otherwise fall back to encrypted/external
  const fullMediaUrl = isExternalUrl
    ? mediaUrl
    : decryptedMediaUrl || `${apiBaseUrl}${mediaUrl}`
  const fullThumbnailUrl =
    isExternalUrl || !thumbnailUrl
      ? thumbnailUrl || fullMediaUrl
      : decryptedThumbnailUrl || `${apiBaseUrl}${thumbnailUrl}`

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
