import React, { useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import { Image, X, Upload } from 'lucide-react'
import './MediaUpload.css'

const MediaUpload = forwardRef(({ onPreview, onSend, disabled }, ref) => {
  const [preview, setPreview] = useState(null)
  const [file, setFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef(null)

  useImperativeHandle(ref, () => ({
    showPreview: selectedFile => {
      handleFilePreview(selectedFile)
    },
    handleSend,
    preview
  }))

  const handleFilePreview = selectedFile => {
    if (!selectedFile) return

    // Validate file type
    const isImage = selectedFile.type.startsWith('image/')
    const isVideo = selectedFile.type.startsWith('video/')

    if (!isImage && !isVideo) {
      alert('Please select an image or video file')
      return
    }

    // Validate size (50MB)
    if (selectedFile.size > 50 * 1024 * 1024) {
      alert('File is too large. Maximum size: 50MB')
      return
    }

    setFile(selectedFile)

    // Create preview
    const reader = new FileReader()
    reader.onload = e => {
      setPreview({
        url: e.target.result,
        type: isImage ? 'image' : 'video',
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

    setUploading(true)
    try {
      await onSend(file)
      setPreview(null)
      setFile(null)
    } catch (err) {
      console.error('Failed to send media:', err)
      alert('Failed to send media')
    } finally {
      setUploading(false)
    }
  }

  const handleCancel = () => {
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
              ) : (
                <video src={preview.url} controls />
              )}
            </div>
            <div className='media-preview-info'>
              <span className='media-filename'>{preview.name}</span>
              <span className='media-filesize'>
                {formatFileSize(preview.size)}
              </span>
            </div>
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
                {uploading ? 'Sending...' : 'Send'}
              </button>
              <button onClick={handleCancel} className='cancel-media-btn'>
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
          accept='image/*,video/*'
          onChange={handleFileSelect}
          style={{ display: 'none' }}
        />
      </div>
    </>
  )
})

export default MediaUpload
