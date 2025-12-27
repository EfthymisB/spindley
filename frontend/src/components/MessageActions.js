import React, { useState, useEffect, useRef } from 'react'
import {
  Clock,
  MoreVertical,
  Pencil,
  PencilOff,
  Reply,
  Trash2
} from 'lucide-react'
import './MessageActions.css'

function MessageActions ({ message, currentUserId, onEdit, onReply, onDelete }) {
  const [showMenu, setShowMenu] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [timeRemaining, setTimeRemaining] = useState(null)
  const wrapperRef = useRef(null)

  useEffect(() => {
    const checkEditWindow = () => {
      // Parse the UTC timestamp from the backend
      const messageTime = new Date(message.timestamp)
      const now = new Date()

      // Calculate difference in milliseconds
      const diffMs = now - messageTime
      const diffMinutes = diffMs / 1000 / 60

      const canStillEdit =
        message.sender_id === currentUserId &&
        message.message_type === 'text' &&
        diffMinutes < 15

      setCanEdit(canStillEdit)

      if (canStillEdit) {
        const remainingMs = 15 * 60 * 1000 - diffMs
        const remainingMinutes = Math.floor(remainingMs / 1000 / 60)
        const remainingSeconds = Math.floor((remainingMs % (1000 * 60)) / 1000)
        setTimeRemaining(
          `${remainingMinutes}:${remainingSeconds.toString().padStart(2, '0')}`
        )
      } else {
        setTimeRemaining(null)
      }
    }

    // Check immediately
    checkEditWindow()

    // Update every second if in edit window
    const interval = setInterval(checkEditWindow, 1000)

    return () => clearInterval(interval)
  }, [message, currentUserId])

  useEffect(() => {
    function handleClickOutside (e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setShowMenu(false)
      }
    }

    function handleKeyDown (e) {
      if (e.key === 'Escape') {
        setShowMenu(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const isOwnMessage = message.sender_id === currentUserId
  const canDelete =
    isOwnMessage &&
    message.message_type !== 'deleted' &&
    message.message_type !== 'system'

  return (
    <div
      ref={wrapperRef}
      className={`message-actions ${showMenu ? 'menu-open' : ''} ${
        isOwnMessage ? 'own-message' : ''
      }`}
    >
      <button
        className='message-actions-toggle'
        onClick={e => {
          e.stopPropagation()
          setShowMenu(!showMenu)
        }}
      >
        <MoreVertical size={18} />
      </button>

      {showMenu && (
        <div
          className={`message-actions-menu ${
            isOwnMessage ? 'own-message' : ''
          }`}
        >
          <button
            onClick={() => {
              onReply(message)
              setShowMenu(false)
            }}
          >
            <Reply size={14} /> Reply
          </button>
          {canEdit && (
            <button
              onClick={() => {
                onEdit(message)
                setShowMenu(false)
              }}
            >
              <Pencil size={14} /> Edit
              {timeRemaining && (
                <span className='edit-timer'>
                  <Clock size={12} /> {timeRemaining}
                </span>
              )}
            </button>
          )}
          {!canEdit && isOwnMessage && message.message_type === 'text' && (
            <button disabled className='edit-expired'>
              <PencilOff size={14} /> Edit expired
            </button>
          )}

          {canDelete && (
            <button
              onClick={() => {
                onDelete(message)
                setShowMenu(false)
              }}
              className='delete-button'
            >
              <Trash2 size={14} /> Delete
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default MessageActions
