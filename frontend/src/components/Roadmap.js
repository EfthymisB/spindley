import React, { useState, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import { Map, X } from 'lucide-react'

import './Roadmap.css'

function Roadmap () {
  const [showRoadmap, setShowRoadmap] = useState(false)
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (showRoadmap && !content) {
      loadRoadmap()
    }
  }, [showRoadmap])

  const loadRoadmap = async () => {
    setLoading(true)
    try {
      const response = await fetch('/system/roadmap.md')
      const text = await response.text()
      setContent(text)
    } catch (err) {
      console.error('Failed to load roadmap:', err)
      setContent('# Error\n\nFailed to load roadmap.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button
        className='roadmap-button'
        onClick={() => setShowRoadmap(true)}
        title='View Roadmap'
      >
        <Map size={20} />
        Roadmap
      </button>

      {showRoadmap && (
        <div
          className='roadmap-modal-overlay'
          onClick={() => setShowRoadmap(false)}
        >
          <div className='roadmap-modal' onClick={e => e.stopPropagation()}>
            <div className='roadmap-header'>
              <h2>
                <Map size={24} />
                App Roadmap
              </h2>
              <button
                className='roadmap-close'
                onClick={() => setShowRoadmap(false)}
              >
                <X size={24} />
              </button>
            </div>

            <div className='roadmap-content'>
              {loading ? (
                <div className='roadmap-loading'>Loading roadmap...</div>
              ) : (
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  rehypePlugins={[rehypeRaw]}
                >
                  {content}
                </ReactMarkdown>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default Roadmap
