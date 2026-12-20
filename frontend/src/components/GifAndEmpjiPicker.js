import React, { useState, useEffect, useRef } from 'react'
import { Smile, Search } from 'lucide-react'
import './GifAndEmpjiPicker.css'
import data from '@emoji-mart/data/sets/15/facebook.json'
import { Picker as EmojiPicker } from 'emoji-mart'

function Picker (props) {
  const ref = useRef(null)
  const instance = useRef(null)
  useEffect(() => {
    const container = ref.current
    instance.current = new EmojiPicker({ ...props, parent: container })
    return () => {
      container.replaceChildren()
      instance.current = null
    }
  }, [])
  useEffect(() => { instance.current?.update(props) }, [props])
  return <div ref={ref} />
}

const GIPHY_API_KEY = import.meta.env.GIPHY_API_KEY

function GifAndEmojiPicker ({ onGifSelect, onEmojiSelect }) {
  const [showGifPicker, setShowGifPicker] = useState(false)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [search, setSearch] = useState('')
  const [gifs, setGifs] = useState([])
  const [loading, setLoading] = useState(false)

  const wrapperRef = useRef(null)

  // Handle clicking outside or pressing Escape
  useEffect(() => {
    function handleClickOutside (e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setShowGifPicker(false)
        setShowEmojiPicker(false)
      }
    }

    function handleKeyDown (e) {
      if (e.key === 'Escape') {
        setShowGifPicker(false)
        setShowEmojiPicker(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, []) // Empty dependency array - only set up listeners once

  // Load trending GIFs when GIF picker opens
  useEffect(() => {
    if (showGifPicker) {
      loadTrendingGifs()
    }
  }, [showGifPicker])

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

  // Debounced search
  useEffect(() => {
    if (showGifPicker) {
      const timer = setTimeout(() => {
        searchGifs(search)
      }, 500)
      return () => clearTimeout(timer)
    }
  }, [search, showGifPicker])

  const handleGifClick = gif => {
    onGifSelect(gif.images.fixed_height.url)
    setShowGifPicker(false)
    setSearch('')
  }

  const handleEmojiSelect = emoji => {
    onEmojiSelect(emoji.native)
    // setShowEmojiPicker(false)
  }

  const toggleGifPicker = () => {
    setShowGifPicker(prev => !prev)
    if (!showGifPicker) {
      setShowEmojiPicker(false)
    }
  }

  const toggleEmojiPicker = () => {
    setShowEmojiPicker(prev => !prev)
    if (!showEmojiPicker) {
      setShowGifPicker(false)
    }
  }

  return (
    <>
      <div ref={wrapperRef} className='gif-picker-container'>
        {showGifPicker && (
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

        {showEmojiPicker && (
          <div className='emoji-picker-popup'>
            <Picker
              data={data}
              onEmojiSelect={handleEmojiSelect}
              perLine={8}
              previewPosition='none'
              emojiSize={20}
              emojiButtonSize={30}
            />
          </div>
        )}
      </div>
      <button
        className='input-action emoji-picker-toggle'
        onClick={toggleEmojiPicker}
        title='Add Emojis'
      >
        <Smile size={18} />
      </button>

      {GIPHY_API_KEY && <button
        className='input-action gif-picker-toggle'
        onClick={toggleGifPicker}
        title='Add GIF'
      >
        <div className='gif-text'>GIF</div>
      </button>}
    </>
  )
}

export default GifAndEmojiPicker
