import { useRef, useState } from 'react'
import './ResizablePanel.css'

export default function ResizablePanel ({ children, side, label }) {
  const left = side === 'left'
  const key = 'spindley.width.' + side
  const min = left ? 230 : 300
  const max = left ? 500 : 740
  const initial = left ? 310 : 390
  const clamp = size => Math.max(min, Math.min(max, size))
  const [size, setSize] = useState(() => clamp(Number(localStorage.getItem(key)) || initial))
  const drag = useRef(null)

  function resize (value) {
    const width = clamp(value)
    setSize(width)
    localStorage.setItem(key, String(width))
  }

  return (
    <div className={'resizable-panel panel-' + side} style={{ '--panel-width': size + 'px' }}>
      {children}
      <div className='panel-divider' role='separator' tabIndex={0}
        aria-label={label} aria-orientation='vertical'
        aria-valuenow={size} aria-valuemin={min} aria-valuemax={max}
        title='Drag or use arrow keys to resize. Double-click to reset.'
        onDoubleClick={() => resize(initial)}
        onKeyDown={e => {
          const step = left ? 16 : -16
          const widths = { ArrowLeft: size - step, ArrowRight: size + step, Home: min, End: max }
          if (Object.hasOwn(widths, e.key)) {
            e.preventDefault()
            resize(widths[e.key])
          }
        }}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, width: e.currentTarget.parentElement.offsetWidth }
        }}
        onPointerMove={e => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const delta = e.clientX - drag.current.x
          setSize(clamp(drag.current.width + (left ? delta : -delta)))
        }}
        onLostPointerCapture={() => {
          drag.current = null
          localStorage.setItem(key, String(size))
        }}
      />
    </div>
  )
}
