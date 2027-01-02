import { useEffect, useRef, useState } from 'react'

export const MAX_ZOOM = 5
const START = { scale: 1, x: 0, y: 0 }

// Keeps the zoomed picture covering its box. x and y move its centre.
export const clampView = ({ scale, x, y }, width, height) => {
  const s = Math.min(Math.max(scale, 1), MAX_ZOOM)
  const limitX = (s - 1) * width / 2
  const limitY = (s - 1) * height / 2
  return {
    scale: s,
    // || 0 turns -0 into 0
    x: Math.min(Math.max(x, -limitX), limitX) || 0,
    y: Math.min(Math.max(y, -limitY), limitY) || 0
  }
}

// Zooms by factor around a point measured from the box's centre, which stays under the pointer
export const zoomAt = (view, factor, px, py, width, height) => {
  const scale = Math.min(Math.max(view.scale * factor, 1), MAX_ZOOM)
  const ratio = scale / view.scale
  return clampView({ scale, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio }, width, height)
}

// Zoom with the wheel, a pinch or the buttons; drag to move around
export function useZoomPan (enabled) {
  const [view, setView] = useState(START)
  const boxRef = useRef(null)
  const pointers = useRef(new Map())

  const zoomBy = (factor, point) => setView(current => {
    const box = boxRef.current?.getBoundingClientRect()
    if (!box) return current
    const px = point ? point.x - box.left - box.width / 2 : 0
    const py = point ? point.y - box.top - box.height / 2 : 0
    return zoomAt(current, factor, px, py, box.width, box.height)
  })

  useEffect(() => {
    setView(START)
    const box = boxRef.current
    if (!enabled || !box) return
    // Not passive, so the wheel zooms instead of scrolling the call
    const wheel = event => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return // Sideways on a touchpad
      event.preventDefault()
      zoomBy(event.deltaY < 0 ? 1.2 : 1 / 1.2, { x: event.clientX, y: event.clientY })
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  }, [enabled])

  const release = event => pointers.current.delete(event.pointerId)
  const handlers = enabled
    ? {
        onPointerDown: event => {
          if (event.target.closest('button, .video-label')) return
          event.currentTarget.setPointerCapture?.(event.pointerId)
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
        },
        onPointerMove: event => {
          const last = pointers.current.get(event.pointerId)
          if (!last) return
          const now = { x: event.clientX, y: event.clientY }
          const others = [...pointers.current].filter(([id]) => id !== event.pointerId)
          pointers.current.set(event.pointerId, now)
          if (others.length === 1) {
            const [, other] = others[0]
            const before = Math.hypot(last.x - other.x, last.y - other.y)
            const after = Math.hypot(now.x - other.x, now.y - other.y)
            if (before > 0) zoomBy(after / before, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 })
          } else if (!others.length) {
            const box = boxRef.current.getBoundingClientRect()
            setView(current => clampView(
              { ...current, x: current.x + now.x - last.x, y: current.y + now.y - last.y },
              box.width, box.height
            ))
          }
        },
        onPointerUp: release,
        onPointerCancel: release
      }
    : {}

  return {
    boxRef,
    handlers,
    scale: view.scale,
    style: enabled ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` } : undefined,
    zoomIn: () => zoomBy(1.5),
    zoomOut: () => zoomBy(1 / 1.5),
    reset: () => setView(START)
  }
}
