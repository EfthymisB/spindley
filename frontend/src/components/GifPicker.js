import React, { useState, useEffect, useRef } from 'react'
import { Image as ImageIcon, Search } from 'lucide-react'
import './GifPicker.css'

const GIPHY_API_KEY = process.env.REACT_APP_GIPHY_API_KEY

function GifPicker ({ onGifSelect }) {
  const [showPicker, setShowPicker] = useState(false)
  const [search, setSearch] = useState('')
  const [gifs, setGifs] = useState([])
  const [loading, setLoading] = useState(false)

  const wrapperRef = useRef(null)

  useEffect(() => {
    if (showPicker) {
      loadTrendingGifs()
    }

    function handleClickOutside (e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setShowPicker(false)
      }
    }

    function handleKeyDown (e) {
      if (e.key === 'Escape') {
        setShowPicker(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [showPicker])

  const loadTrendingGifs = async () => {
    setLoading(true)
    try {
      const response = await fetch(
        `https://api.giphy.com/v1/gifs/trending?api_key=${GIPHY_API_KEY}&limit=20`
      )
      const data = await response.json()
      setGifs(data.data)
    } catch (err) {
      console.error('Failed to load GIFs:', err)
    } finally {
      setLoading(false)
    }
  }

  const searchGifs = async query => {
    if (!query.trim()) {
      loadTrendingGifs()
      return
    }

    setLoading(true)
    try {
      const response = await fetch(
        `https://api.giphy.com/v1/gifs/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(
          query
        )}&limit=20`
      )
      const data = await response.json()
      setGifs(data.data)
    } catch (err) {
      console.error('Failed to search GIFs:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (showPicker) {
      const timer = setTimeout(() => {
        searchGifs(search)
      }, 500)
      return () => clearTimeout(timer)
    }
  }, [search, showPicker])

  const handleGifClick = gif => {
    onGifSelect(gif.images.fixed_height.url)
    setShowPicker(false)
    setSearch('')
  }

  return (
    <div ref={wrapperRef} className='gif-picker-container'>
      <button
        className='gif-picker-toggle'
        onClick={() => setShowPicker(!showPicker)}
        title='Add GIF'
      >
        {/* <ImageIcon size={20} /> */}
        <div className='gif-text'> GIF</div>
      </button>

      {showPicker && (
        <div className='gif-picker-popup'>
          <div className='gif-picker-header'>
            <div className='gif-search'>
              <Search size={14} />
              <input
                type='text'
                placeholder='Search GIFs...'
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className='gif-grid'>
            {loading ? (
              <div className='gif-loading'>Loading...</div>
            ) : (
              gifs.map(gif => (
                <div
                  key={gif.id}
                  className='gif-item'
                  onClick={() => handleGifClick(gif)}
                >
                  <img
                    src={gif.images.fixed_height_small.url}
                    alt={gif.title}
                  />
                </div>
              ))
            )}
          </div>

          <div className='gif-footer'>
            Powered by{' '}
            <a href='https://giphy.com' target='_blank' rel='noreferrer'>
              GIPHY
            </a>
          </div>
        </div>
      )}
    </div>
  )
}

export default GifPicker
