import React, { useState, useEffect, useRef } from 'react'
import {
  Clock,
  SmilePlus,
  MoreVertical,
  Pencil,
  PencilOff,
  Reply,
  Trash2
} from 'lucide-react'
import './MessageActions.css'
import Utils from './Utils'

import { addMessageReaction, getMessageReactions } from '../services/api'

function MessageActions ({ message, currentUserId, onEdit, onReply, onDelete }) {
  const [showActionsMenu, setShowActionsMenu] = useState(false)
  const [showReactionsMenu, setShowReactionsMenu] = useState(false)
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
        setShowActionsMenu(false)
        setShowReactionsMenu(false)
      }
    }

    function handleKeyDown (e) {
      if (e.key === 'Escape') {
        setShowActionsMenu(false)
        setShowReactionsMenu(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const handleActionsClick = () => {
    setShowActionsMenu(!showActionsMenu)
    if (!showActionsMenu) {
      setShowReactionsMenu(false)
    }
  }

  const handleReactionsClick = () => {
    setShowReactionsMenu(!showReactionsMenu)
    if (!showReactionsMenu) {
      setShowActionsMenu(false)
    }
  }

  const handleReactToMessage = async emoji_name => {
    try {
      await addMessageReaction(message.id, emoji_name)
    } catch (err) {
      console.error('Failed to add reaction to message:', err)
      alert(err.response?.data?.detail || 'Failed to delete message')
    }
  }

  const isOwnMessage = message.sender_id === currentUserId
  const canDelete =
    isOwnMessage &&
    message.message_type !== 'deleted' &&
    message.message_type !== 'system'

  return (
    <div
      ref={wrapperRef}
      className={`message-actions ${showActionsMenu ? 'menu-open' : ''} ${
        isOwnMessage ? 'own-message' : ''
      }`}
    >
      <div className='message-toggles'>
        <button
          className='message-actions-toggle'
          onClick={e => {
            e.stopPropagation()
            handleActionsClick()
          }}
          title='Message actions'
        >
          <MoreVertical size={18} />
        </button>

        <button
          className='message-reaction-toggle'
          onClick={e => {
            e.stopPropagation()
            handleReactionsClick()
          }}
          title='React to message'
        >
          <SmilePlus size={18} />
        </button>
      </div>

      {showActionsMenu && (
        <div
          className={`message-actions-menu ${
            isOwnMessage ? 'own-message' : ''
          }`}
        >
          <button
            onClick={() => {
              onReply(message)
              setShowActionsMenu(false)
            }}
          >
            <Reply size={14} /> Reply
          </button>
          {canEdit && (
            <button
              onClick={() => {
                onEdit(message)
                setShowActionsMenu(false)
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
                setShowActionsMenu(false)
              }}
              className='delete-button'
            >
              <Trash2 size={14} /> Delete
            </button>
          )}
        </div>
      )}

      {showReactionsMenu && (
        <div
          className={`message-reaction-menu ${
            isOwnMessage ? 'own-message' : ''
          }`}
        >
          <div className='message-reactions-container'>
            {Object.entries(Utils.reactions).map(([emoji_name, emoji]) => (
              <button
                key={emoji_name}
                onClick={() => {
                  handleReactToMessage(emoji_name)
                  setShowReactionsMenu(false)
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default MessageActions
