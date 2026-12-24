import React, { useRef, useState, useEffect } from 'react'
import { Camera, X, ZoomIn, ZoomOut } from 'lucide-react'
import { getFullMediaUrl } from '../config'
import './AvatarUpload.css'

function AvatarUpload ({ currentAvatarUrl, username, onUpload, setToast }) {
  const fileInputRef = useRef(null)
  const canvasRef = useRef(null)
  const [showCropper, setShowCropper] = useState(false)
  const [imageSrc, setImageSrc] = useState(null)
  const [hasAlpha, setHasAlpha] = useState(false)
  const [imagePosition, setImagePosition] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 })
  const imageRef = useRef(null)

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

    // Load image for cropping
    const reader = new FileReader()
    reader.onload = e => {
      const img = new Image()
      img.onload = () => {
        setImageSrc(img)
        setImageSize({ width: img.width, height: img.height })

        // Check for alpha channel
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        const imageData = ctx.getImageData(0, 0, img.width, img.height)
        const data = imageData.data
        let hasTransparency = false
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 255) {
            hasTransparency = true
            break
          }
        }
        setHasAlpha(hasTransparency)

        // Reset position and zoom
        setImagePosition({ x: 0, y: 0 })
        setZoom(1)
        setShowCropper(true)
      }
      img.src = e.target.result
    }
    reader.readAsDataURL(file)

    // Reset input
    e.target.value = ''
  }

  useEffect(() => {
    if (showCropper && imageSrc && canvasRef.current) {
      drawCropPreview()
    }
  }, [imagePosition, zoom, imageSrc, showCropper])

  const drawCropPreview = () => {
    const canvas = canvasRef.current
    if (!canvas || !imageSrc) return

    const ctx = canvas.getContext('2d')
    const canvasSize = 400
    canvas.width = canvasSize
    canvas.height = canvasSize

    ctx.clearRect(0, 0, canvasSize, canvasSize)

    // Fixed crop area in center (300x300)
    const cropSize = 300
    const cropX = (canvasSize - cropSize) / 2
    const cropY = (canvasSize - cropSize) / 2

    // Calculate base scale to fit image
    const baseScale = Math.min(
      cropSize / imageSize.width,
      cropSize / imageSize.height
    )

    // Apply zoom to the scale
    const scale = baseScale * zoom

    const scaledWidth = imageSize.width * scale
    const scaledHeight = imageSize.height * scale

    // Image position (centered + user offset)
    const imageX = (canvasSize - scaledWidth) / 2 + imagePosition.x
    const imageY = (canvasSize - scaledHeight) / 2 + imagePosition.y

    // Draw image
    ctx.drawImage(imageSrc, imageX, imageY, scaledWidth, scaledHeight)

    // Draw darkened overlay everywhere
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)'
    ctx.fillRect(0, 0, canvasSize, canvasSize)

    // Clear crop area (remove overlay)
    ctx.clearRect(cropX, cropY, cropSize, cropSize)

    // Redraw the cropped portion (clipped)
    ctx.save()
    ctx.beginPath()
    ctx.rect(cropX, cropY, cropSize, cropSize)
    ctx.clip()
    ctx.drawImage(imageSrc, imageX, imageY, scaledWidth, scaledHeight)
    ctx.restore()

    // Draw crop border
    ctx.strokeStyle = '#667eea'
    ctx.lineWidth = 2
    ctx.strokeRect(cropX, cropY, cropSize, cropSize)

    // Draw corner handles
    const handleSize = 10
    ctx.fillStyle = '#667eea'
    ;[
      [cropX, cropY],
      [cropX + cropSize, cropY],
      [cropX, cropY + cropSize],
      [cropX + cropSize, cropY + cropSize]
    ].forEach(([x, y]) => {
      ctx.fillRect(
        x - handleSize / 2,
        y - handleSize / 2,
        handleSize,
        handleSize
      )
    })
  }

  const handleMouseDown = e => {
    const canvas = canvasRef.current
    if (!canvas) return

    // The canvas can be shown smaller than it is drawn
    const rect = canvas.getBoundingClientRect()
    const x = (e.clientX - rect.left) * canvas.width / rect.width
    const y = (e.clientY - rect.top) * canvas.height / rect.height

    setIsDragging(true)
    setDragStart({ x, y })
  }

  const handleMouseMove = e => {
    if (!isDragging) return

    const canvas = canvasRef.current
    if (!canvas) return

    const rect = canvas.getBoundingClientRect()
    const x = (e.clientX - rect.left) * canvas.width / rect.width
    const y = (e.clientY - rect.top) * canvas.height / rect.height

    const deltaX = x - dragStart.x
    const deltaY = y - dragStart.y

    setImagePosition(prev => ({
      x: prev.x + deltaX,
      y: prev.y + deltaY
    }))

    setDragStart({ x, y })
  }

  const handleMouseUp = () => {
    setIsDragging(false)
  }

  const handleZoomIn = () => {
    setZoom(prev => Math.min(prev + 0.1, 3))
  }

  const handleZoomOut = () => {
    setZoom(prev => Math.max(prev - 0.1, 0.5))
  }

  const handleCropConfirm = async () => {
    if (!imageSrc) return

    const canvasSize = 400
    const cropSize = 300
    const cropX = (canvasSize - cropSize) / 2
    const cropY = (canvasSize - cropSize) / 2

    // Calculate base scale to fit image
    const baseScale = Math.min(
      cropSize / imageSize.width,
      cropSize / imageSize.height
    )

    // Apply zoom to the scale
    const scale = baseScale * zoom

    const scaledWidth = imageSize.width * scale
    const scaledHeight = imageSize.height * scale

    // Image position (centered + user offset)
    const imageX = (canvasSize - scaledWidth) / 2 + imagePosition.x
    const imageY = (canvasSize - scaledHeight) / 2 + imagePosition.y

    // Calculate which part of the original image is visible in the crop area
    // Convert crop area coordinates back to source image coordinates
    const sourceX = (cropX - imageX) / scale
    const sourceY = (cropY - imageY) / scale
    const sourceSize = cropSize / scale

    // Create a canvas for the final cropped image
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    canvas.width = 120
    canvas.height = 120

    // Draw the cropped portion scaled to 120x120
    ctx.drawImage(
      imageSrc,
      sourceX,
      sourceY,
      sourceSize,
      sourceSize,
      0,
      0,
      120,
      120
    )

    // Convert to blob
    const mimeType = hasAlpha ? 'image/png' : 'image/webp'
    const quality = 0.92

    canvas.toBlob(
      async blob => {
        if (!blob) {
          setToast({
            message: 'Failed to process image',
            type: 'error'
          })
          return
        }

        // Create a File object from the blob
        const fileName = `avatar_${Date.now()}.${hasAlpha ? 'png' : 'webp'}`
        const file = new File([blob], fileName, { type: mimeType })

        try {
          await onUpload(file)
          setShowCropper(false)
          setImageSrc(null)
        } catch (err) {
          console.error('Failed to upload avatar:', err)
          setToast({
            message: 'Failed to upload avatar',
            type: 'error'
          })
        }
      },
      mimeType,
      quality
    )
  }

  const handleCropCancel = () => {
    setShowCropper(false)
    setImageSrc(null)
  }

  return (
    <>
      <div className='avatar-upload-container'>
        <div
          className='avatar-preview'
          role='button' tabIndex={0} aria-label='Change profile photo'
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={e => {
            if (['Enter', ' '].includes(e.key)) {
              e.preventDefault()
              fileInputRef.current?.click()
            }
          }}
        >
          {currentAvatarUrl ? (
            <img
              src={getFullMediaUrl(currentAvatarUrl)}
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

      {/* Crop Modal */}
      {showCropper && (
        <div className='crop-modal-overlay'>
          <div className='crop-modal'>
            <div className='crop-modal-header'>
              <h3>Crop Avatar</h3>
              <button onClick={handleCropCancel} className='crop-close-btn'>
                <X size={20} />
              </button>
            </div>

            <div className='crop-modal-body'>
              <div className='crop-instructions'>
                Drag to reposition • Use zoom controls to adjust size
              </div>

              <canvas
                ref={canvasRef}
                className='crop-canvas'
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
              />

              <div className='crop-controls'>
                <button
                  onClick={handleZoomOut}
                  className='crop-zoom-btn'
                  title='Zoom Out'
                >
                  <ZoomOut size={18} />
                </button>
                <input
                  type='range'
                  min='0.5'
                  max='3'
                  step='0.1'
                  value={zoom}
                  onChange={e => setZoom(parseFloat(e.target.value))}
                  className='crop-zoom-slider'
                />
                <button
                  onClick={handleZoomIn}
                  className='crop-zoom-btn'
                  title='Zoom In'
                >
                  <ZoomIn size={18} />
                </button>
              </div>

              <div className='crop-info'>
                Output: 120×120px • Format: {hasAlpha ? 'PNG' : 'WebP'}
              </div>
            </div>

            <div className='crop-modal-footer'>
              <button onClick={handleCropCancel} className='crop-cancel-btn'>
                Cancel
              </button>
              <button onClick={handleCropConfirm} className='crop-confirm-btn'>
                Crop & Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default AvatarUpload
