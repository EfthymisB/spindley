import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
  forwardRef
} from 'react'

import {
  Clock,
  SmilePlus,
  MoreVertical,
  Pencil,
  PencilOff,
  Reply,
  Star,
  Trash2,
  MessageSquare
} from 'lucide-react'

import { deleteMessage, starMessage } from '../services/api'

import './MessageActions.css'

import ConfirmModal from './ConfirmModal'
import Utils from './Utils'

import { addMessageReaction, getMessageReactions } from '../services/api'

const MessageActions = forwardRef(
  (
    { message, currentUserId, onEdit, onReply, onStartThread, setToast },
    ref
  ) => {
    const [showActionsMenu, setShowActionsMenu] = useState(false)
    const [showReactionsMenu, setShowReactionsMenu] = useState(false)
    const [canEdit, setCanEdit] = useState(false)
    const [timeRemaining, setTimeRemaining] = useState(null)
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

    const wrapperRef = useRef(null)
    const hoverTimeoutRef = useRef(null)

    useEffect(() => {
      const checkEditWindow = () => {
        // Parse the UTC timestamp from the backend
        const messageTime = new Date(message.timestamp)
        const now = new Date()

        // Calculate difference in milliseconds
        const diffMs = now - messageTime

        const canStillEdit = Utils.canEditMessage(message, currentUserId)

        setCanEdit(canStillEdit)

        if (canStillEdit) {
          const remainingMs = Utils.EDIT_WINDOW_MS - diffMs
          const remainingMinutes = Math.floor(remainingMs / 1000 / 60)
          const remainingSeconds = Math.floor(
            (remainingMs % (1000 * 60)) / 1000
          )
          setTimeRemaining(
            `${remainingMinutes}:${remainingSeconds
              .toString()
              .padStart(2, '0')}`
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
      // Clear any pending hover timeout
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current)
        hoverTimeoutRef.current = null
      }

      setShowReactionsMenu(!showReactionsMenu)
      if (!showReactionsMenu) {
        setShowActionsMenu(false)
      }
    }

    const handleReactionsMouseEnter = () => {
      // Don't start hover timeout if menu is already open
      if (showReactionsMenu) return

      // Start a timeout to show the menu after 1.5 seconds
      hoverTimeoutRef.current = setTimeout(() => {
        setShowReactionsMenu(true)
        setShowActionsMenu(false)
      }, 500)
    }

    const handleReactionsMouseLeave = () => {
      // Clear the timeout if user moves mouse away before it triggers
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current)
        hoverTimeoutRef.current = null
      }
    }

    const handleDeleteMessage = useCallback(async () => {
      try {
        await deleteMessage(message.id)
      } catch (err) {
        console.error('Failed to delete message:', err)

        setToast({
          message: err.response?.data?.detail || 'Failed to delete message',
          type: 'error'
        })
      }
    }, [message.id, setToast])

    const handleStar = async () => {
      try {
        await starMessage(message.id, !message.is_starred)
      } catch (err) {
        console.error('Failed to star message:', err)
        setToast({
          message: err.response?.data?.detail || 'Failed to star message',
          type: 'error'
        })
      }
    }

    // Expose closeMenus method to parent via ref
    useImperativeHandle(ref, () => ({
      closeMenus: () => {
        setShowActionsMenu(false)
        setShowReactionsMenu(false)
        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current)
          hoverTimeoutRef.current = null
        }
      }
    }))

    // Cleanup timeout on unmount
    useEffect(() => {
      return () => {
        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current)
        }
      }
    }, [])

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
            onMouseEnter={handleReactionsMouseEnter}
            onMouseLeave={handleReactionsMouseLeave}
            title='React to message (click or hover)'
          >
            <SmilePlus size={18} />
          </button>

          {typeof message.id === 'number' && message.message_type !== 'deleted' && (
            <button
              className={`message-star-toggle ${message.is_starred ? 'starred' : ''}`}
              onClick={e => {
                e.stopPropagation()
                handleStar()
              }}
              title={message.is_starred ? 'Unstar message' : 'Star message'}
              aria-pressed={Boolean(message.is_starred)}
            >
              <Star size={18} />
            </button>
          )}
        </div>

        {showActionsMenu && (
          <div
            className={`message-actions-menu ${
              isOwnMessage ? 'own-message' : ''
            }`}
          >
            {onReply && (
              <button
                onClick={() => {
                  onReply(message)
                  setShowActionsMenu(false)
                }}
              >
                <Reply size={14} /> Reply
              </button>
            )}
            {!message.is_thread_parent && !message.thread_id && onStartThread && (
              <button
                onClick={() => {
                  onStartThread(message)
                  setShowActionsMenu(false)
                }}
              >
                <MessageSquare size={14} /> Start Thread
              </button>
            )}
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
                onClick={e => {
                  e.stopPropagation()
                  setShowDeleteConfirm(true)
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
            onMouseEnter={handleReactionsMouseEnter}
            onMouseLeave={handleReactionsMouseLeave}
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

        {showDeleteConfirm && (
          <ConfirmModal
            title='Delete Message?'
            message='Are you sure you want to DELETE this message? This is permanent and cannot be reversed!'
            confirmText='Yes, permanently Delete'
            cancelText='Cancel'
            onConfirm={() => {
              handleDeleteMessage()
              setShowDeleteConfirm(false)
            }}
            onCancel={() => {
              setShowDeleteConfirm(false)
            }}
            variant='danger'
          />
        )}
      </div>
    )
  }
)

MessageActions.displayName = 'MessageActions'

export default MessageActions
