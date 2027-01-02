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
import fileHelpers from '../utils/fileHelpers'
import { downloadFile, useDecryptedFile } from '../utils/decryptedFile'
import PdfViewer from './PDFViewer'

function MediaDisplay ({
  mediaUrl,
  mediaType,
  thumbnailUrl,
  pages,
  mediaSize,
  filename,
  isReply = false,
  compressed = false,
  roomName,
  time, // Shown on top of photos and videos
  onOpen // Shows the image full screen
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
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

  const file = useDecryptedFile(
    mediaUrl,
    roomName,
    mediaType === 'image'
      ? 'image/jpeg'
      : mediaType === 'video'
      ? 'video/mp4'
      : 'application/octet-stream'
  )
  const thumbnail = useDecryptedFile(thumbnailUrl, roomName, 'image/jpeg')
  const decryptedMediaUrl = file?.url
  const decryptedThumbnailUrl = thumbnail?.url

  // Contents of documents that have a preview
  useEffect(() => {
    if (!file) return
    const category = fileHelpers.getFileCategory(filename)
    if (category === 'pdf') {
      file.blob.arrayBuffer().then(buffer => setArrayBuffer(new Uint8Array(buffer)))
    } else if (category === 'text') {
      file.blob.text().then(setFileContent)
    }
  }, [file, filename])

  // Nothing until it is decrypted, because the encrypted file shows as a broken image
  const fullMediaUrl = isExternalUrl
    ? getFullMediaUrl(mediaUrl)
    : decryptedMediaUrl
  const fullThumbnailUrl =
    isExternalUrl || !thumbnailUrl
      ? getFullMediaUrl(thumbnailUrl) || fullMediaUrl
      : decryptedThumbnailUrl

  if (isExternalUrl && !fullMediaUrl) return <><span>External media disabled</span>{time}</>

  const compressedBadge = compressed && (
    <span className='media-compressed' title='Compressed version of the original'>Compressed</span>
  )

  const handleDownload = () => fullMediaUrl && downloadFile(fullMediaUrl, filename)

  if (mediaType === 'image' || mediaType === 'gif') {
    return (
      <div
        className={`media-message ${isReply ? 'reply' : ''}`}
        {...(!isReply && {
          role: 'button', tabIndex: 0, 'aria-label': 'View full image',
          onClick: onOpen,
          onKeyDown: event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onOpen()
            }
          }
        })}
      >
        <img src={fullThumbnailUrl} alt='Image' />
        {!fullThumbnailUrl && <span className='media-loading'>Photo</span>}
        {compressedBadge}
        {time}
      </div>
    )
  }

  if (mediaType === 'video') {
    return (
      <div className='media-message'>
        <video src={fullMediaUrl} controls />
        {compressedBadge}
        {time}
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
