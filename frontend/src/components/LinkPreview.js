import React, { useState, useEffect } from 'react'
import { Globe } from 'lucide-react'
import { getApiUrl } from '../config'
import './LinkPreview.css'

function LinkPreview({ url }) {
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    const fetchPreview = async () => {
      try {
        setLoading(true)
        setError(false)

        // Use backend endpoint to fetch metadata (avoids CORS issues)
        const response = await fetch(
          `${getApiUrl()}/link-preview?url=${encodeURIComponent(url)}`,
          {
            headers: {
              Authorization: `Bearer ${localStorage.getItem('token')}`
            }
          }
        )

        if (!response.ok) {
          throw new Error('Failed to fetch preview')
        }

        const data = await response.json()
        console.log('📎 Link preview data:', data)
        setPreview(data)
      } catch (err) {
        console.debug('Failed to fetch link preview:', err)
        setError(true)
      } finally {
        setLoading(false)
      }
    }

    fetchPreview()
  }, [url])

  if (loading) {
    return (
      <div className="link-preview loading">
        <div className="link-preview-content">
          <Globe size={16} />
          <span>Loading preview...</span>
        </div>
      </div>
    )
  }

  if (error || !preview) {
    return null // Don't show anything if preview fails
  }

  const handleClick = (e) => {
    e.stopPropagation()
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="link-preview" onClick={handleClick}>
      {preview.image && (
        <div className="link-preview-image">
          <img
            src={preview.image}
            alt={preview.title}
            onError={(e) => {
              e.target.style.display = 'none'
            }}
          />
        </div>
      )}
      <div className="link-preview-content">
        <div className="link-preview-title">
          {preview.title}
        </div>
        {preview.description && (
          <div className="link-preview-description">
            {preview.description}
          </div>
        )}
        <div className="link-preview-url">
          <Globe size={11} />
          {preview.siteName}
        </div>
      </div>
    </div>
  )
}

export default LinkPreview
