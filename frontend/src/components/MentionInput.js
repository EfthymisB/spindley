import React, { useState, useRef, useEffect } from 'react'
import './MentionInput.css'
import Avatar from './Avatar'

function MentionInput ({
  value,
  onChange,
  onKeyPress,
  placeholder,
  users,
  currentUserId
}) {
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [suggestions, setSuggestions] = useState([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [mentionStart, setMentionStart] = useState(null)
  const textareaRef = useRef(null)

  // Filter users (exclude current user)
  const availableUsers = users.filter(u => u.id !== currentUserId)

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return

    const cursorPos = textarea.selectionStart
    const textBeforeCursor = value.substring(0, cursorPos)

    // Check if we're typing after an @
    const lastAtIndex = textBeforeCursor.lastIndexOf('@')
    const textAfterAt = textBeforeCursor.substring(lastAtIndex + 1)

    // Check if there's a space after @ (would end mention)
    const hasSpaceAfterAt = textAfterAt.includes(' ')

    if (lastAtIndex !== -1 && !hasSpaceAfterAt && textAfterAt.length >= 0) {
      // We're in a mention
      const query = textAfterAt.toLowerCase()
      const filtered = availableUsers.filter(user =>
        user.username.toLowerCase().startsWith(query)
      )

      if (filtered.length > 0) {
        setSuggestions(filtered)
        setShowSuggestions(true)
        setMentionStart(lastAtIndex)
        setSelectedIndex(0)
      } else {
        setShowSuggestions(false)
      }
    } else {
      setShowSuggestions(false)
    }
  }, [value, availableUsers])

  const insertMention = username => {
    const textarea = textareaRef.current
    const cursorPos = textarea.selectionStart
    const textBefore = value.substring(0, mentionStart)
    const textAfter = value.substring(cursorPos)

    const newText = `${textBefore}@${username} ${textAfter}`
    onChange({ target: { value: newText } })

    setShowSuggestions(false)

    // Set cursor position after mention
    setTimeout(() => {
      const newCursorPos = mentionStart + username.length + 2
      textarea.setSelectionRange(newCursorPos, newCursorPos)
      textarea.focus()
    }, 0)
  }

  const handleKeyDown = e => {
    if (showSuggestions) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIndex(prev => (prev + 1) % suggestions.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIndex(
          prev => (prev - 1 + suggestions.length) % suggestions.length
        )
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        insertMention(suggestions[selectedIndex].username)
      } else if (e.key === 'Escape') {
        setShowSuggestions(false)
      }
    }
  }

  return (
    <div className='mention-input-container'>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={onChange}
        onKeyPress={onKeyPress}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        rows='1'
      />

      {showSuggestions && (
        <div className='mention-suggestions'>
          {suggestions.map((user, index) => (
            <div
              key={user.id}
              className={`mention-suggestion ${
                index === selectedIndex ? 'selected' : ''
              }`}
              onClick={() => insertMention(user.username)}
            >
              <Avatar
                avatarUrl={user.avatar_url}
                username={user.username}
                size='tiny'
              />
              <span className='mention-username'>@{user.username}</span>
              {user.is_online && <span className='mention-online-dot'></span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default MentionInput
