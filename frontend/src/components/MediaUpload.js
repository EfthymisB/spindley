import React, { useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import { Image, X, Upload, FileText } from 'lucide-react'
import { canCompress } from '../utils/compressMedia'
import './MediaUpload.css'

// Allowed MIME types for documents
const ALLOWED_DOCUMENT_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/vnd.rar'
]

const MediaUpload = forwardRef(({ onPreview, onSend, disabled }, ref) => {
  const [preview, setPreview] = useState(null)
  const [file, setFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [compress, setCompress] = useState(true)
  const [progress, setProgress] = useState(null) // Of the compression, 0 to 1
  const fileInputRef = useRef(null)
  const sendingRef = useRef(null)

  useImperativeHandle(ref, () => ({
    showPreview: selectedFile => {
      handleFilePreview(selectedFile)
    },
    handleSend,
    // Text can be sent while a file is on its way
    preview: uploading ? null : preview
  }))

  const handleFilePreview = selectedFile => {
    if (!selectedFile) return

    if (uploading) {
      alert('Please wait until the current file is sent')
      return
    }

    // Validate file type
    const isImage = selectedFile.type.startsWith('image/')
    const isVideo = selectedFile.type.startsWith('video/')
    const isDocument = ALLOWED_DOCUMENT_TYPES.includes(selectedFile.type)

    if (!isImage && !isVideo && !isDocument) {
      alert(
        'Unsupported file type. Allowed types: images, videos, PDFs, Word documents, Excel files, text files, and ZIP/RAR archives'
      )
      return
    }

    // Validate size (50MB)
    if (selectedFile.size > 50 * 1024 * 1024) {
      alert('File is too large. Maximum size: 50MB')
      return
    }

    setFile(selectedFile)
    setCompress(true)

    // Create preview
    const reader = new FileReader()
    reader.onload = e => {
      let fileType = 'image'
      if (isVideo) fileType = 'video'
      else if (isDocument) fileType = 'document'

      setPreview({
        url: e.target.result,
        type: fileType,
        name: selectedFile.name,
        size: selectedFile.size
      })
      onPreview()
    }
    reader.readAsDataURL(selectedFile)
  }

  const handleFileSelect = e => {
    const selectedFile = e.target.files[0]
    if (!selectedFile) return

    handleFilePreview(selectedFile)

    // Reset input
    e.target.value = ''
  }

  const handleSend = async () => {
    if (!file || uploading) return

    const sending = new AbortController()
    sendingRef.current = sending
    setUploading(true)
    try {
      await onSend(file, {
        compress: compress && canCompress(file),
        onProgress: value => { if (!sending.signal.aborted) setProgress(value) },
        signal: sending.signal
      })
      if (!sending.signal.aborted) handleCancel()
    } catch (err) {
      if (sending.signal.aborted) return
      console.error('Failed to send media:', err)
      alert('Failed to send media')
      setUploading(false)
      setProgress(null)
    }
  }

  const handleCancel = () => {
    sendingRef.current?.abort()
    sendingRef.current = null
    setUploading(false)
    setProgress(null)
    setPreview(null)
    setFile(null)
  }

  const formatFileSize = bytes => {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  // Get the container element for the portal
  const previewContainer = document.getElementById('media-preview-placeholder')

  return (
    <>
      {preview &&
        previewContainer &&
        createPortal(
          <div className='media-preview-container'>
            <div className='media-preview'>
              {preview.type === 'image' ? (
                <img src={preview.url} alt='Preview' />
              ) : preview.type === 'video' ? (
                <video src={preview.url} controls />
              ) : (
                <div className='document-preview-upload'>
                  <FileText size={64} />
                  <p>{preview.name}</p>
                </div>
              )}
            </div>
            <div className='media-preview-info'>
              <span className='media-filename'>{preview.name}</span>
              <span className='media-filesize'>
                {formatFileSize(preview.size)}
              </span>
            </div>
            {canCompress(file) && (
              <label className='media-compress'>
                <input
                  type='checkbox'
                  checked={compress}
                  disabled={uploading}
                  onChange={e => setCompress(e.target.checked)}
                />
                Compress
              </label>
            )}
            <div className='media-preview-actions'>
              <button
                onClick={handleSend}
                disabled={uploading}
                className='send-media-btn'
              >
                {uploading ? (
                  <Upload className='spinning' size={16} />
                ) : (
                  <Upload size={16} />
                )}
                {progress !== null
                  ? `Compressing ${Math.round(progress * 100)}%`
                  : uploading ? 'Sending...' : 'Send'}
              </button>
              <button onClick={handleCancel} aria-label='Cancel' className='cancel-media-btn'>
                <X size={16} />
              </button>
            </div>
          </div>,
          previewContainer
        )}
      <div className='input-action media-upload-container'>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled}
          className='media-upload-button'
          title='Upload image or video'
        >
          <Image size={18} />
        </button>
        <input
          ref={fileInputRef}
          type='file'
          accept='image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip,.rar'
          onChange={handleFileSelect}
          style={{ display: 'none' }}
        />
      </div>
    </>
  )
})

export default MediaUpload
