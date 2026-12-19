import { fetchAttachment } from '../services/api'
import React, { useState, useEffect } from 'react'
import {
  X,
  Download,
  FileText,
  File,
  FileSpreadsheet,
  FileArchive
} from 'lucide-react'

import './MediaUpload.css'
import { getFullMediaUrl } from '../config'
import cryptoService from '../services/crypto'
import fileHelpers from '../utils/fileHelpers'
import PdfViewer from './PDFViewer'

function MediaDisplay ({
  mediaUrl,
  mediaType,
  thumbnailUrl,
  width,
  height,
  pages,
  mediaSize,
  timestamp,
  filename,
  isReply = false,
  roomName
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [decryptedMediaUrl, setDecryptedMediaUrl] = useState(null)
  const [decryptedThumbnailUrl, setDecryptedThumbnailUrl] = useState(null)
  const [isDecrypting, setIsDecrypting] = useState(false)
  const [arrayBuffer, setArrayBuffer] = useState(null)
  const [fileContent, setFileContent] = useState('')

  useEffect(() => {
    if (!lightboxOpen) return
    const close = event => {
      if (event.key === 'Escape') setLightboxOpen(false)
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [lightboxOpen])

  const isExternalUrl =
    mediaUrl?.startsWith('http://') || mediaUrl?.startsWith('https://')

  // Decrypt media on mount
  useEffect(() => {
    const decryptMedia = async () => {
      // Skip if external URL (GIFs from Giphy) or reply preview
      if (isExternalUrl || !roomName) return

      setIsDecrypting(true)
      try {
        // Decrypt main media
        if (mediaUrl) {
          const fullMediaUrl = getFullMediaUrl(mediaUrl)
          const response = await fetchAttachment(fullMediaUrl)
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

          if (fileHelpers.getFileCategory(filename) == 'pdf') {
            const arrayBuffer = await decryptedBlob.arrayBuffer()
            setArrayBuffer(new Uint8Array(arrayBuffer))
          } else if (fileHelpers.getFileCategory(filename) == 'text') {
            const reader = new FileReader()
            reader.onload = e => {
              setFileContent(e.target.result)
            }
            reader.onerror = () => {
              alert('Error reading file. Please try again.')
            }
            reader.readAsText(decryptedBlob)
          }
        }

        // Decrypt thumbnail if exists
        if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
          const fullThumbnailUrl = getFullMediaUrl(thumbnailUrl)
          const response = await fetchAttachment(fullThumbnailUrl)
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

  // Use decrypted URLs if available, otherwise fall back to encrypted/external
  const fullMediaUrl = isExternalUrl
    ? getFullMediaUrl(mediaUrl)
    : decryptedMediaUrl || getFullMediaUrl(mediaUrl)
  const fullThumbnailUrl =
    isExternalUrl || !thumbnailUrl
      ? getFullMediaUrl(thumbnailUrl) || fullMediaUrl
      : decryptedThumbnailUrl || getFullMediaUrl(thumbnailUrl)

  if (isExternalUrl && !fullMediaUrl) return <span>External media disabled</span>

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
      window.open(fullMediaUrl, '_blank', 'noopener,noreferrer')
    }
  }
  if (mediaType === 'image' || mediaType === 'gif') {
    return (
      <>
        <div
          className={`media-message ${isReply ? 'reply' : ''}`}
          {...(!isReply && {
            role: 'button', tabIndex: 0, 'aria-label': 'View full image',
            onClick: () => setLightboxOpen(true),
            onKeyDown: event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                setLightboxOpen(true)
              }
            }
          })}
        >
          <img src={fullThumbnailUrl} alt='Image' />
        </div>

        {lightboxOpen && (
          <div className='lightbox' onClick={() => setLightboxOpen(false)}>
            <div
              className='lightbox-content'
              onClick={e => e.stopPropagation()}
            >
              <div className='lightbox-btns'>
                <button
                  className='lightbox-close' aria-label='Close preview'
                  onClick={() => setLightboxOpen(false)}
                >
                  <X size={24} />
                </button>
                <button className='lightbox-download' aria-label='Download file' onClick={handleDownload}>
                  <Download size={20} />
                </button>
              </div>
              <img src={fullMediaUrl} alt='Full size' />
              <div className='document-preview'>
                <div className='document-info'>
                  <div className='document-filename'>{filename}</div>
                  <div className='document-meta'>
                    {[
                      timestamp && `${new Date(timestamp).toLocaleString()}`,
                      width && height && `${width} x ${height} `,
                      mediaSize && `${fileHelpers.formatFileSize(mediaSize)}`
                    ]
                      .filter(Boolean)
                      .join(' • ')}
                  </div>
                </div>
              </div>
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

  if (mediaType === 'document') {
    const fileCategory = fileHelpers.getFileCategory(
      filename,
      'application/octet-stream'
    )
    const fileExt = fileHelpers.getFileExtension(filename)

    // Icon mapping for different file types
    const getFileIcon = () => {
      switch (fileCategory) {
        case 'pdf':
          return <FileText size={24} color='hsl(0, 70%, 55%)' />
        case 'word':
          return <FileText size={24} color='#2563eb' />
        case 'excel':
          return <FileSpreadsheet size={24} color='#16a34a' />
        case 'text':
          return <FileText size={24} color='#6b7280' />
        case 'archive':
          return <FileArchive size={24} color='#f59e0b' />
        default:
          return <File size={24} color='#6b7280' />
      }
    }

    return (
      <>
        <div className='document-message' onClick={() => setLightboxOpen(true)}>
          {thumbnailUrl && (
            <div className='document-thumbnail-preview'>
              <img src={fullThumbnailUrl} title={filename} />
            </div>
          )}
          <div className='document-preview'>
            <div className='document-icon'>{getFileIcon()}</div>
            <div className='document-info'>
              <div className='document-filename'>{filename}</div>
              <div className='document-meta'>
                {[
                  fileExt.toUpperCase(),
                  pages && `${pages} pages`,
                  mediaSize && `${fileHelpers.formatFileSize(mediaSize)}`
                ]
                  .filter(Boolean)
                  .join(' • ')}
              </div>
            </div>
          </div>
        </div>

        {lightboxOpen && (
          <div className='lightbox' onClick={() => setLightboxOpen(false)}>
            <div
              className='lightbox-content document-lightbox'
              onClick={e => e.stopPropagation()}
            >
              <div className='lightbox-btns'>
                {fileHelpers.supportsPreview(filename) && (
                  <button
                    className='lightbox-download' aria-label='Download file'
                    onClick={handleDownload}
                  >
                    <Download size={20} />
                    Download
                  </button>
                )}
                <button
                  className='lightbox-close' aria-label='Close preview'
                  onClick={() => setLightboxOpen(false)}
                >
                  <X size={24} />
                </button>
              </div>

              {/* Preview for supported file types */}
              {fileCategory === 'pdf' && thumbnailUrl && (
                <PdfViewer arrayBuffer={arrayBuffer} />
              )}

              {fileCategory === 'text' && fullThumbnailUrl ? (
                <div className='text-preview-container'>
                  <div className='text-preview'>
                    <h3>{filename}</h3>
                    <div className='text-preview-content'>
                      {fileContent ? (
                        <p>{fileContent}</p>
                      ) : (
                        'No content available'
                      )}
                    </div>
                  </div>
                </div>
              ) : null}

              {!fileHelpers.supportsPreview(filename, '') && (
                <div className='no-preview'>
                  <div className='document-icon-large'>{getFileIcon()}</div>
                  <h3>{filename}</h3>
                  <p>Preview not available for this file type</p>
                  <button
                    className='download-button-large'
                    onClick={handleDownload}
                  >
                    <Download size={20} />
                    Download to view
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </>
    )
  }

  return null
}

export default MediaDisplay
