import { useEffect, useRef, useState } from 'react'
import { RotateCw, ZoomIn, ZoomOut } from 'lucide-react'
import { Dialog } from './Feedback'
import './PhotoCropper.css'

const SIZE = 400 // Of the preview
const CROP = 300 // The square in its middle that is kept
const OUTPUT = 200 // The server keeps no more, so photos of any size become small here

// The photo around the middle of the square. At zoom 1 it just fills the square
function drawPhoto (context, photo, { x, y, zoom, turns }) {
  const scale = zoom * CROP / Math.min(photo.width, photo.height)
  context.save()
  context.imageSmoothingQuality = 'high'
  context.translate(SIZE / 2 + x, SIZE / 2 + y)
  context.rotate(turns * Math.PI / 2)
  context.scale(scale, scale)
  context.drawImage(photo, -photo.width / 2, -photo.height / 2)
  context.restore()
}

function PhotoCropper ({ file, onSave, onClose, setToast }) {
  const canvasRef = useRef(null)
  const dragRef = useRef(null)
  const [photo, setPhoto] = useState(null)
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1, turns: 0 })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => setPhoto(image)
    image.onerror = () => {
      setToast({ message: 'This photo cannot be opened. Try a JPEG or PNG.', type: 'error' })
      onClose()
    }
    image.src = url
    return () => {
      image.onload = image.onerror = null
      URL.revokeObjectURL(url)
    }
  }, [file])

  useEffect(() => {
    if (!photo) return
    const context = canvasRef.current.getContext('2d')
    const edge = (SIZE - CROP) / 2
    context.clearRect(0, 0, SIZE, SIZE)
    context.fillStyle = 'white' // Same as in the result, where the photo does not reach
    context.fillRect(edge, edge, CROP, CROP)
    drawPhoto(context, photo, view)
    context.fillStyle = 'rgba(0, 0, 0, 0.55)'
    context.beginPath()
    context.rect(0, 0, SIZE, SIZE)
    context.rect(edge, edge, CROP, CROP)
    context.fill('evenodd')
    context.strokeStyle = '#7c83f7'
    context.lineWidth = 2
    context.strokeRect(edge, edge, CROP, CROP)
  }, [photo, view])

  const zoomTo = zoom => setView(view => ({ ...view, zoom: Math.min(3, Math.max(0.5, zoom)) }))

  const drag = event => {
    if (!dragRef.current) return
    const { x, y } = dragRef.current
    const scale = SIZE / canvasRef.current.getBoundingClientRect().width // It is smaller on phones
    dragRef.current = { x: event.clientX, y: event.clientY }
    setView(view => ({ ...view, x: view.x + (event.clientX - x) * scale, y: view.y + (event.clientY - y) * scale }))
  }

  const save = async () => {
    setSaving(true)
    try {
      const canvas = Object.assign(document.createElement('canvas'), { width: OUTPUT, height: OUTPUT })
      const context = canvas.getContext('2d')
      context.fillStyle = 'white'
      context.fillRect(0, 0, OUTPUT, OUTPUT)
      context.scale(OUTPUT / CROP, OUTPUT / CROP)
      context.translate((CROP - SIZE) / 2, (CROP - SIZE) / 2)
      drawPhoto(context, photo, view)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92))
      await onSave(new File([blob], 'photo.jpg', { type: 'image/jpeg' }))
      onClose()
    } catch (err) {
      console.error('Failed to save photo:', err)
      setToast({ message: err.response?.data?.detail || 'The photo could not be saved. Please try again.', type: 'error' })
      setSaving(false)
    }
  }

  return (
    <Dialog title='Adjust photo' onClose={onClose}>
      <div className='photo-cropper'>
        <p>Drag the photo to move it.</p>
        <canvas ref={canvasRef} width={SIZE} height={SIZE}
          onPointerDown={event => {
            event.currentTarget.setPointerCapture(event.pointerId)
            dragRef.current = { x: event.clientX, y: event.clientY }
          }}
          onPointerMove={drag}
          onPointerUp={() => { dragRef.current = null }}
          onPointerCancel={() => { dragRef.current = null }} />
        <div className='photo-cropper-controls'>
          <button type='button' title='Zoom out' onClick={() => zoomTo(view.zoom - 0.1)}><ZoomOut size={20} /></button>
          <input type='range' aria-label='Zoom' min='0.5' max='3' step='0.05' value={view.zoom}
            onChange={event => zoomTo(Number(event.target.value))} />
          <button type='button' title='Zoom in' onClick={() => zoomTo(view.zoom + 0.1)}><ZoomIn size={20} /></button>
          {/* Turns around the middle of the square, not of the photo */}
          <button type='button' title='Rotate'
            onClick={() => setView(({ x, y, zoom, turns }) => ({ x: -y, y: x, zoom, turns: (turns + 1) % 4 }))}>
            <RotateCw size={20} />
          </button>
        </div>
        <button type='button' className='settings-button primary' disabled={!photo || saving} onClick={save}>
          {saving ? 'Saving...' : 'Save photo'}
        </button>
      </div>
    </Dialog>
  )
}

export default PhotoCropper
