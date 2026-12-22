import React, { useState } from 'react'
import { WrapText } from 'lucide-react'
import 'highlight.js/styles/github-dark.css'
import './CodeBlock.css'

// Sideways swipes on a wide snippet scroll it. They do not reply or open the side menu.
const keepSwipe = event => {
  const { scrollWidth, clientWidth } = event.currentTarget
  if (scrollWidth > clientWidth) event.stopPropagation()
}

function CodeBlock ({ children }) {
  const [wrap, setWrap] = useState(false)
  return (
    <div className={wrap ? 'code-block wrap' : 'code-block'}>
      <button
        type='button' title='Wrap lines' aria-label='Wrap lines' aria-pressed={wrap}
        onClick={() => setWrap(!wrap)}
      >
        <WrapText size={16} />
      </button>
      <pre tabIndex={0} onTouchStart={keepSwipe} onTouchMove={keepSwipe} onTouchEnd={keepSwipe}>
        {children}
      </pre>
    </div>
  )
}

export default CodeBlock
