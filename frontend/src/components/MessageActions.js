import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
  forwardRef
} from 'react'
import { flushSync } from 'react-dom'

import {
  Clock,
  Copy,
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
import { Dialog } from './Feedback'
import Utils from './Utils'

import { addMessageReaction, getMessageReactions } from '../services/api'

// The same condition as in MessageActions.css, where these screens only keep the menu button
const onPhone = () => window.matchMedia('(max-width: 768px), (hover: none)').matches

// A menu beside a wide message, or above the first one on the screen, would be cut off by the edge of the chat
const keepInside = menu => {
  if (!menu) return
  const area = menu.closest('.messages, .thread-messages').getBoundingClientRect()
  const box = menu.getBoundingClientRect()
  const x = Math.max(area.left + 8 - box.left, 0) + Math.min(area.right - 8 - box.right, 0)
  // Below its buttons instead of above
  const y = box.top < area.top ? box.height + menu.parentElement.offsetHeight + 16 : 0
  menu.style.translate = `${x}px ${y}px`
}

const MessageActions = forwardRef(
  (
    { message, photos, reactedBy, currentUserId, onEdit, onReply, onStartThread, setToast },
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
        for (const { id } of photos ?? [message]) await deleteMessage(id)
      } catch (err) {
        console.error('Failed to delete message:', err)

        setToast({
          message: err.response?.data?.detail || 'Failed to delete message',
          type: 'error'
        })
      }
    }, [message.id, photos, setToast])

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

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(message.content)
        setToast({ message: 'Message copied', type: 'success' })
      } catch (err) {
        console.error('Failed to copy message:', err)
        setToast({ message: 'Could not copy the message', type: 'error' })
      }
    }

    // Expose closeMenus method to parent via ref
    useImperativeHandle(ref, () => ({
      react: handleReactToMessage,
      open: () => setShowActionsMenu(true),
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

    const handleReactToMessage = async (emoji_name, id = message.id) => {
      try {
        await addMessageReaction(id, emoji_name)
      } catch (err) {
        console.error('Failed to react to message:', err)
        setToast({ message: err.response?.data?.detail || 'Failed to react to message', type: 'error' })
      }
    }

    const isOwnMessage = message.sender_id === currentUserId
    const canDelete =
      isOwnMessage &&
      message.message_type !== 'deleted' &&
      message.message_type !== 'system'

    // Closes the menu first. The panel on phones keeps the focus away from the text field while it is open
    const choose = action => {
      flushSync(() => setShowActionsMenu(false))
      action()
    }

    const canStar = typeof message.id === 'number' && message.message_type !== 'deleted'

    const reactions = Object.entries(Utils.reactions).map(([emoji_name, emoji]) => (
      <button
        key={emoji_name}
        aria-label={emoji_name.replaceAll('_', ' ')}
        onClick={() => {
          handleReactToMessage(emoji_name)
          setShowReactionsMenu(false)
          setShowActionsMenu(false)
        }}
      >
        {emoji}
      </button>
    ))

    const actions = (
      <>
        {onReply && (
          <button onClick={() => choose(() => onReply(message))}>
            <Reply size={14} /> Reply
          </button>
        )}
        {message.message_type === 'text' && (
          <button onClick={() => choose(handleCopy)}>
            <Copy size={14} /> Copy
          </button>
        )}
        {!message.is_thread_parent && !message.thread_id && onStartThread && (
          <button onClick={() => choose(() => onStartThread(message))}>
            <MessageSquare size={14} /> Start Thread
          </button>
        )}
        {canEdit && (
          <button onClick={() => choose(() => onEdit(message))}>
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
      </>
    )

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

          {canStar && (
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

        {showActionsMenu && (onPhone() ? (
          <Dialog title='Message actions' onClose={() => setShowActionsMenu(false)}>
            <div className='message-sheet'>
              <div className='message-reactions-container'>{reactions}</div>
              {/* Without a mouse there is no title to read */}
              {reactedBy.map(({ emoji, people }) => (
                <p key={emoji} className='message-reacted-by'>{Utils.reactions[emoji]} {people.join(', ')}</p>
              ))}
              {canStar && (
                <button onClick={() => choose(handleStar)}>
                  <Star size={14} /> {message.is_starred ? 'Unstar' : 'Star'}
                </button>
              )}
              {actions}
            </div>
          </Dialog>
        ) : (
          <div
            ref={keepInside}
            className={`message-actions-menu ${
              isOwnMessage ? 'own-message' : ''
            }`}
          >
            {actions}
          </div>
        ))}

        {showReactionsMenu && (
          <div
            ref={keepInside}
            className={`message-reaction-menu ${
              isOwnMessage ? 'own-message' : ''
            }`}
            onMouseEnter={handleReactionsMouseEnter}
            onMouseLeave={handleReactionsMouseLeave}
          >
            <div className='message-reactions-container'>
              {reactions}
            </div>
          </div>
        )}

        {showDeleteConfirm && (
          <ConfirmModal
            title={photos ? `Delete ${photos.length} Photos?` : 'Delete Message?'}
            message={`Are you sure you want to DELETE ${photos ? 'these photos' : 'this message'}? This is permanent and cannot be reversed!`}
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
