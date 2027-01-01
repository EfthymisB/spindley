import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { SpindleySpinner } from '../motion/Loading'
import { getFullMediaUrl } from '../config'
import { downloadFile, useDecryptedFile } from '../utils/decryptedFile'
import fileHelpers from '../utils/fileHelpers'
import { useName } from '../utils/people'
import { useZoomPan } from '../utils/useZoomPan'
import './ImageViewer.css'

// The slide before the first image while the chat has older messages. Reaching it loads them.
const OLDER = 'older'

const useImageUrl = message => {
  const external = /^https?:/.test(message?.media_url ?? '')
  const file = useDecryptedFile(message?.media_url, message?.room.name, 'image/jpeg')
  return external ? getFullMediaUrl(message.media_url) : file?.url
}

// Zooms with the wheel or two fingers while it is the current one
function Slide ({ message, current }) {
  const url = useImageUrl(message)
  const { boxRef, handlers, scale, style } = useZoomPan(Boolean(current && url))

  // Two fingers zoom, and do not also move to the next image
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const stop = event => { if (event.touches.length > 1 && event.cancelable) event.preventDefault() }
    const events = ['touchstart', 'touchmove']
    events.forEach(name => box.addEventListener(name, stop, { passive: false }))
    return () => events.forEach(name => box.removeEventListener(name, stop))
  }, [url])

  return url
    ? (
      <div ref={boxRef} {...handlers} className={`image-viewer-zoom ${scale > 1 ? 'zoomed' : ''}`}>
        <img src={url} alt={message.media_filename || 'Image'} style={style} draggable={false} />
      </div>
      )
    : <SpindleySpinner size={36} label='Loading' />
}

// Full screen images of a chat. Swipe, use the arrow keys or the buttons to move between them.
function ImageViewer ({ messages, openedId, onClose, hasOlder = false, loadingOlder = false, onLoadOlder }) {
  const [currentId, setCurrentId] = useState(openedId)
  const viewerRef = useRef(null)
  const name = useName()
  const trackRef = useRef(null)
  const settleTimer = useRef(null)
  const shown = useRef({})
  const firstId = useRef(null)

  const images = messages.filter(
    msg => ['image', 'gif'].includes(msg.message_type) && getFullMediaUrl(msg.media_url)
  )
  const ids = [...(hasOlder ? [OLDER] : []), ...images.map(msg => msg.id)]
  const index = ids.indexOf(currentId)
  const current = images.find(msg => msg.id === currentId)
  const currentUrl = useImageUrl(current)

  const go = step => {
    if (ids[index + step] !== undefined) setCurrentId(ids[index + step])
  }

  useEffect(() => {
    const opener = document.activeElement
    viewerRef.current.focus()
    return () => {
      clearTimeout(settleTimer.current)
      opener?.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
      else return
      e.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  // The image was deleted
  useEffect(() => {
    if (index < 0 && currentId !== OLDER) onClose()
  }, [index])

  // Slide to the next image, but jump when older ones were added in front
  useLayoutEffect(() => {
    if (index < 0) return
    // Or it would go back to the image of an earlier scroll
    clearTimeout(settleTimer.current)
    const { index: from, count } = shown.current
    const slide =
      count === ids.length &&
      Math.abs(index - from) === 1 &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    trackRef.current.scrollTo({
      left: index * trackRef.current.clientWidth,
      behavior: slide ? 'smooth' : 'instant'
    })
    shown.current = { index, count: ids.length }
  }, [index, ids.length])

  useEffect(() => {
    if (currentId !== OLDER) {
      firstId.current = images[0]?.id
      return
    }
    if (loadingOlder) return
    const before = images.findIndex(msg => msg.id === firstId.current) - 1
    if (before >= 0) setCurrentId(images[before].id)
    else if (!hasOlder) setCurrentId(firstId.current)
    else onLoadOlder().then(loaded => !loaded && setCurrentId(firstId.current))
  }, [currentId, images.length, messages.length, hasOlder, loadingOlder])

  // After a swipe
  const handleScroll = () => {
    clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(() => {
      const track = trackRef.current
      const id = ids[Math.round(track.scrollLeft / track.clientWidth)]
      if (id !== undefined) setCurrentId(id)
    }, 100)
  }

  const stop = e => e.stopPropagation()

  const handleClick = e => {
    // The zoom area takes the clicks on its image
    const target = document.elementFromPoint(e.clientX, e.clientY) ?? e.target
    if (!e.target.closest('.zoomed, button') && !target.closest('img, button, .image-viewer-info')) onClose()
  }

  return (
    <div
      ref={viewerRef}
      className='image-viewer'
      role='dialog'
      aria-modal='true'
      aria-label='Image preview'
      tabIndex={-1}
      onClick={handleClick}
      // Swipes here are not for the side menu
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
    >
      <div className='image-viewer-track' ref={trackRef} onScroll={handleScroll}>
        {ids.map((id, i) => (
          <div className='image-viewer-slide' key={id} aria-hidden={i !== index}>
            {id === OLDER
              ? <SpindleySpinner label='Loading older images' />
              : Math.abs(i - index) <= 2 && <Slide message={images.find(msg => msg.id === id)} current={i === index} />}
          </div>
        ))}
      </div>

      <div className='image-viewer-btns'>
        <button
          aria-label='Download file'
          disabled={!currentUrl}
          onClick={() => downloadFile(currentUrl, current.media_filename)}
        >
          <Download size={20} />
        </button>
        <button aria-label='Close preview' onClick={onClose}>
          <X size={24} />
        </button>
      </div>

      <button
        className='image-viewer-step previous'
        aria-label='Previous image'
        disabled={index <= 0}
        onClick={() => go(-1)}
      >
        <ChevronLeft size={28} />
      </button>
      <button
        className='image-viewer-step next'
        aria-label='Next image'
        disabled={index >= ids.length - 1}
        onClick={() => go(1)}
      >
        <ChevronRight size={28} />
      </button>

      {current && (
        <div className='image-viewer-info'>
          <div>
            <strong>{name(current.sender_username)}</strong>
            <time dateTime={current.timestamp}>
              {new Date(current.timestamp).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            </time>
          </div>
          {current.media_filename && (
            <div className='image-viewer-name' title={current.media_filename}>{current.media_filename}</div>
          )}
          <div className='image-viewer-facts'>
            {[
              current.media_width && current.media_height &&
                `${current.media_width} × ${current.media_height}`,
              current.media_size && fileHelpers.formatFileSize(current.media_size),
              current.media_compressed && 'Compressed'
            ].filter(Boolean).map(fact => <span key={fact}>{fact}</span>)}
          </div>
        </div>
      )}
    </div>
  )
}

export default ImageViewer
