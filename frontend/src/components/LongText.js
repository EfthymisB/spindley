import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

// Higher than what .long-text.collapsed shows, so that no message hides only a line or two
const MAX_HEIGHT = 400

function LongText ({ children }) {
  const textRef = useRef(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    const measure = () => setLong(textRef.current.offsetHeight > MAX_HEIGHT)
    measure() // Before it is drawn, so that the chat does not jump
    const observer = new ResizeObserver(measure)
    observer.observe(textRef.current)
    return () => observer.disconnect()
  }, [])

  const toggle = event => {
    const message = event.currentTarget.closest('.message-container')
    flushSync(() => setOpen(!open))
    if (open) message?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <>
      <div className={long && !open ? 'long-text collapsed' : 'long-text'}>
        <div ref={textRef}>{children}</div>
      </div>
      {long && (
        <button className='read-more' aria-expanded={open} onClick={toggle}>
          {open ? 'Read less' : 'Read more'}
        </button>
      )}
    </>
  )
}

export default LongText
