import React from 'react'
import { Send, Check, CheckCheck } from 'lucide-react'

// Reactions need to match the ones in the backend
// TODO: define them ine one place that is easier to update
const reactions = {
  thumbs_up: '👍',
  thumbs_down: '👎',
  love: '❤️',
  laugh: '😂',
  wow: '😮',
  cry: '😢',
  curious: '🤔'
}

function formatDate (date) {
  const now = new Date()
  const isToday = date.toDateString() === now.toDateString()
  const isSameWeek =
    (now - date) / (1000 * 60 * 60 * 24) < 7 &&
    date.getFullYear() === now.getFullYear()
  const isSameYear = date.getFullYear() === now.getFullYear()

  const formatTime = d =>
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const formatDateParts = d => ({
    day: d.getDate().toString().padStart(2, '0'),
    month: (d.getMonth() + 1).toString().padStart(2, '0'),
    year: d.getFullYear(),
    weekday: d.toLocaleString('en-US', { weekday: 'short' })
  })

  const { day, month, year, weekday } = formatDateParts(date)

  if (isToday) {
    return formatTime(date)
  } else if (isSameWeek) {
    return `${weekday} ${formatTime(date)}`
  } else if (isSameYear) {
    return `${day}-${month} ${formatTime(date)}`
  } else {
    return `${day}-${month}-${year} ${formatTime(date)}`
  }
}

const formatTimestamp = isoString => {
  if (!isoString) return ''

  const date = new Date(isoString)
  const now = new Date()
  const diffMs = now - date
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m`
  if (diffHours < 24) return `${diffHours}h`
  if (diffDays < 7)
    return date.toLocaleDateString('en-US', { weekday: 'short' })
  // if (diffDays < 7) return `${diffDays}d`
  if (now.getFullYear() === date.getFullYear())
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric'
    })

  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  })
}

const isSystemMessage = message => message?.message_type?.startsWith('system.')

// The server refuses edits after 15 minutes
const EDIT_WINDOW_MS = 15 * 60 * 1000

const canEditMessage = (message, userId) =>
  message.sender_id === userId &&
  message.message_type === 'text' &&
  Date.now() - new Date(message.timestamp) < EDIT_WINDOW_MS

const getMessageReceiptIcon = message => {
  if (isSystemMessage(message)) return null

  switch (message.status) {
    case 'sending':
      return <Send size={16} />

    case 'sent':
      return <Check size={16} />

    case 'delivered':
      return <CheckCheck size={16} />

    case 'read':
      return (
        <span className='read-checkmark'>
          <CheckCheck size={16} />
        </span>
      )

    default:
      return null
  }
}

const handleMessageClick = messageId => {
  // Scroll to message in main chat
  const messageElement = document.querySelector(
    `[data-message-id="${messageId}"], [data-photo-ids~="${messageId}"]`
  )
  if (messageElement) {
    // Not smooth: a chat that grows as the scroll starts would stay at the bottom
    messageElement.scrollIntoView({ behavior: 'instant', block: 'center' })
    messageElement.classList.add('highlight-message')
    setTimeout(() => {
      messageElement.classList.remove('highlight-message')
    }, 2000)
  }
}

/**
 * Single Utils export
 */
function lastSeen (value, now = new Date()) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Offline'
  if (date.toDateString() === now.toDateString()) {
    const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    return 'Last seen at ' + time
  }
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return 'Last seen yesterday'
  return 'Last seen ' + date.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' })
  })
}

const Utils = {
  lastSeen,
  formatDate,
  formatTimestamp,
  isSystemMessage,
  EDIT_WINDOW_MS,
  canEditMessage,
  getMessageReceiptIcon,
  handleMessageClick,
  reactions
}

export default Utils
