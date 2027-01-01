import React, { useRef, useState, forwardRef, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import { Image, X, Upload, FileText } from 'lucide-react'
import FileInput from './FileInput'
import { v4 as uuidv4 } from 'uuid'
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

const MAX_FILES = 10
const MAX_SIZE = 50 * 1024 * 1024

const problemWith = ({ type, size, name }) => {
  if (!type.startsWith('image/') && !type.startsWith('video/') && !ALLOWED_DOCUMENT_TYPES.includes(type)) {
    return `${name}: unsupported file type. Allowed types: images, videos, PDFs, Word documents, Excel files, text files, and ZIP/RAR archives`
  }
  return size > MAX_SIZE && `${name}: the file is too large. Maximum size: 50MB`
}

const MediaUpload = forwardRef(({ onPreview, onSend, disabled }, ref) => {
  const [files, setFiles] = useState([]) // Each with a url for its preview
  const [uploading, setUploading] = useState(false)
  const [total, setTotal] = useState(0)
  const [compress, setCompress] = useState(true)
  const [progress, setProgress] = useState(null) // Of the compression, 0 to 1
  const fileInputRef = useRef(null)
  const sendingRef = useRef(null)
  const albumRef = useRef(null)

  const addFiles = added => {
    if (!added.length) return
    if (uploading) {
      alert('Please wait until the current files are sent')
      return
    }
    const problems = added.map(problemWith).filter(Boolean)
    const fitting = added.filter(file => !problemWith(file))
    if (files.length + fitting.length > MAX_FILES) problems.push(`You can send up to ${MAX_FILES} files at a time`)
    if (problems.length) alert(problems.join('\n'))
    const room = fitting.slice(0, MAX_FILES - files.length)
    if (!room.length) return
    if (!files.length) {
      setCompress(true)
      albumRef.current = null // Not part of what was sent before
    }
    setFiles([...files, ...room.map(file => ({ file, url: URL.createObjectURL(file) }))])
    onPreview()
  }

  const remove = gone => {
    URL.revokeObjectURL(gone.url)
    setFiles(files => files.filter(entry => entry !== gone))
  }

  useImperativeHandle(ref, () => ({
    addFiles,
    handleSend,
    // Text can be sent while files are on their way
    preview: !uploading && files.length > 0
  }))

  const handleSend = async () => {
    if (!files.length || uploading) return

    const sending = new AbortController()
    sendingRef.current = sending
    setUploading(true)
    setTotal(files.length)
    // What failed joins the others when it is sent again
    if (files.length > 1) albumRef.current ??= uuidv4()
    for (const entry of files) {
      const sent = await onSend(entry.file, {
        albumId: albumRef.current,
        compress: compress && canCompress(entry.file),
        onProgress: value => { if (!sending.signal.aborted) setProgress(value) },
        signal: sending.signal
      })
      if (sending.signal.aborted) return
      if (!sent) { // The rest stays, to try again
        setUploading(false)
        setProgress(null)
        return
      }
      remove(entry)
    }
    handleCancel()
  }

  const handleCancel = () => {
    sendingRef.current?.abort()
    sendingRef.current = null
    albumRef.current = null
    setUploading(false)
    setProgress(null)
    files.forEach(({ url }) => URL.revokeObjectURL(url))
    setFiles([])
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
      {files.length > 0 &&
        previewContainer &&
        createPortal(
          <div className='media-preview-container'>
            {files.length === 1 ? (
              <div className='media-preview'>
                {files[0].file.type.startsWith('image/') ? (
                  <img src={files[0].url} alt='Preview' />
                ) : files[0].file.type.startsWith('video/') ? (
                  <video src={files[0].url} controls />
                ) : (
                  <div className='document-preview-upload'>
                    <FileText size={64} />
                    <p>{files[0].file.name}</p>
                  </div>
                )}
              </div>
            ) : (
              <div className='media-preview-list'>
                {files.map(entry => (
                  <div key={entry.url} title={entry.file.name}>
                    {entry.file.type.startsWith('image/') ? (
                      <img src={entry.url} alt={entry.file.name} />
                    ) : entry.file.type.startsWith('video/') ? (
                      <video src={entry.url} muted />
                    ) : (
                      <><FileText size={28} /><span>{entry.file.name}</span></>
                    )}
                    {!uploading && (
                      <button type='button' aria-label={`Remove ${entry.file.name}`} onClick={() => remove(entry)}>
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className='media-preview-info'>
              <span className='media-filename'>
                {files.length === 1 ? files[0].file.name : `${files.length} files`}
              </span>
              <span className='media-filesize'>
                {formatFileSize(files.reduce((size, { file }) => size + file.size, 0))}
              </span>
            </div>
            {files.some(({ file }) => canCompress(file)) && (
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
                {uploading && total > 1 && ` (${total - files.length + 1} of ${total})`}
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
          onClick={() => fileInputRef.current.open()}
          disabled={disabled}
          className='media-upload-button'
          title='Upload photos, videos or files'
        >
          <Image size={18} />
        </button>
        <FileInput
          ref={fileInputRef}
          video
          accept='image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip,.rar'
          onFiles={addFiles}
        />
      </div>
    </>
  )
})

export default MediaUpload
