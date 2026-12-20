import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useMemo,
  useCallback
} from 'react'
import './MentionInput.css'
import Avatar from './Avatar'

const MentionInput = forwardRef(
  ({ value, onChange, onKeyPress, onUpFromTop, placeholder, users, currentUserId }, ref) => {
    const [showSuggestions, setShowSuggestions] = useState(false)
    const [suggestions, setSuggestions] = useState([])
    const [selectedIndex, setSelectedIndex] = useState(0)
    const [mentionStart, setMentionStart] = useState(null)
    const textareaRef = useRef(null)
    const filterTimeoutRef = useRef(null)

    // Filter users (exclude current user) - memoized
    const availableUsers = useMemo(
      () => users.filter(u => u.id !== currentUserId),
      [users, currentUserId]
    )

    // Debounced mention detection
    useEffect(() => {
      // Clear previous timeout
      if (filterTimeoutRef.current) {
        clearTimeout(filterTimeoutRef.current)
      }

      // Debounce by 150ms
      filterTimeoutRef.current = setTimeout(() => {
        const textarea = textareaRef.current
        if (!textarea) return

        const cursorPos = textarea.selectionStart
        const textBeforeCursor = value.substring(0, cursorPos)

        // Check if we're typing after an @
        const lastAtIndex = textBeforeCursor.lastIndexOf('@')

        if (lastAtIndex === -1) {
          if (showSuggestions) setShowSuggestions(false)
          return
        }

        const textAfterAt = textBeforeCursor.substring(lastAtIndex + 1)
        const hasSpaceAfterAt = textAfterAt.includes(' ')

        if (!hasSpaceAfterAt) {
          const query = textAfterAt.toLowerCase()

          // Only filter if query is reasonable length
          if (query.length > 20) {
            if (showSuggestions) setShowSuggestions(false)
            return
          }

          const filtered = availableUsers.filter(user =>
            user.username.toLowerCase().startsWith(query)
          )

          if (filtered.length > 0) {
            setSuggestions(filtered)
            if (!showSuggestions) setShowSuggestions(true)
            setMentionStart(lastAtIndex)
            setSelectedIndex(0)
          } else {
            if (showSuggestions) setShowSuggestions(false)
          }
        } else {
          if (showSuggestions) setShowSuggestions(false)
        }
      }, 150) // Increased debounce to 150ms

      return () => {
        if (filterTimeoutRef.current) {
          clearTimeout(filterTimeoutRef.current)
        }
      }
    }, [value, availableUsers, showSuggestions])

    const insertMention = useCallback(
      username => {
        const textarea = textareaRef.current
        if (!textarea) return

        const cursorPos = textarea.selectionStart
        const textBefore = value.substring(0, mentionStart)
        const textAfter = value.substring(cursorPos)

        const newText = `${textBefore}@${username} ${textAfter}`

        onChange({ target: { value: newText } })
        setShowSuggestions(false)

        setTimeout(() => {
          const newCursorPos = mentionStart + username.length + 2
          textarea.setSelectionRange(newCursorPos, newCursorPos)
          focusInput()
        }, 0)
      },
      [value, mentionStart, onChange]
    )

    const handleKeyDown = useCallback(
      e => {
        if (showSuggestions && suggestions.length > 0) {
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
            return
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setShowSuggestions(false)
          }
        }

        if (
          e.key === 'ArrowUp' && onUpFromTop && !showSuggestions && !e.repeat &&
          !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
        ) {
          // The browser moves the cursor first. On the top line it stays put or goes to the start.
          // shortcut: from the very start of a wrapped line it also goes to the start, measure lines if that bothers anyone
          const { target } = e
          const { selectionStart, selectionEnd } = target
          const firstLine = !value.slice(0, selectionStart).includes('\n')
          setTimeout(() => {
            const stayed =
              target.selectionStart === selectionStart && target.selectionEnd === selectionEnd
            if (stayed || (firstLine && target.selectionEnd === 0)) onUpFromTop()
          }, 0)
        }

        if (e.key === 'Enter' && !e.shiftKey && !showSuggestions) {
          if (onKeyPress) {
            onKeyPress(e)
          }
        }
      },
      [showSuggestions, suggestions, selectedIndex, insertMention, onKeyPress, onUpFromTop, value]
    )

    const focusInput = () => {
      if (textareaRef.current) {
        textareaRef.current.focus()
      }
    }

    useImperativeHandle(
      ref,
      () => ({
        insertText: text => {
          if (textareaRef.current) {
            const cursorPos = textareaRef.current.selectionStart
            const textBefore = value.substring(0, cursorPos)
            const textAfter = value.substring(cursorPos)
            const newValue = textBefore + text + textAfter

            onChange({ target: { value: newValue } })

            setTimeout(() => {
              if (textareaRef.current) {
                focusInput()
                textareaRef.current.setSelectionRange(
                  cursorPos + text.length,
                  cursorPos + text.length
                )
              }
            }, 0)
          }
        },
        focusInput,
        // Once the new text is in the field
        focusEnd: () =>
          setTimeout(() => {
            const textarea = textareaRef.current
            textarea?.focus()
            textarea?.setSelectionRange(textarea.value.length, textarea.value.length)
          }, 0)
      }),
      [value, onChange]
    )

    return (
      <div className='mention-input-container'>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={onChange}
          onKeyDown={handleKeyDown}
          aria-label='Message' placeholder={placeholder}
          rows='1'
        />

        {showSuggestions && suggestions.length > 0 && (
          <div className='mention-suggestions'>
            {suggestions.slice(0, 5).map((user, index) => (
              <div
                key={user.id}
                className={`mention-suggestion ${
                  index === selectedIndex ? 'selected' : ''
                }`}
                onClick={() => insertMention(user.username)}
                onMouseDown={e => e.preventDefault()}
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
)

export default MentionInput
