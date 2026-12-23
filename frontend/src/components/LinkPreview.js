import React, { useState, useEffect } from 'react'
import { Globe } from 'lucide-react'
import { getLinkPreview } from '../services/api'
import './LinkPreview.css'

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/
const previews = new Map()

// The first web link of a message, outside code
export const firstLink = content =>
  content?.replace(/```[\s\S]*?```|`[^`]*`/g, '').match(URL_PATTERN)?.[0]

function LinkPreview ({ url }) {
  const [preview, setPreview] = useState(null)

  useEffect(() => {
    if (!previews.has(url)) {
      previews.set(url, getLinkPreview(url).then(res => res.data, err => {
        // 404: no preview, or previews are off. Anything else, such as a rate limit, is tried again later.
        if (err.response?.status !== 404) previews.delete(url)
        return null
      }))
    }
    let current = true
    previews.get(url).then(data => current && setPreview(data))
    return () => { current = false }
  }, [url])

  if (!preview) return null
  return (
    <a className='link-preview' href={url} target='_blank' rel='noreferrer'>
      {preview.image && (
        <div className='link-preview-image'>
          <img src={preview.image} alt='' />
        </div>
      )}
      <div className='link-preview-content'>
        <div className='link-preview-title'>{preview.title}</div>
        {preview.description && (
          <div className='link-preview-description'>{preview.description}</div>
        )}
        <div className='link-preview-url'>
          <Globe size={11} />
          {preview.siteName}
        </div>
      </div>
    </a>
  )
}

export default LinkPreview
