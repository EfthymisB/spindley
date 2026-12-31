import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useLayoutEffect,
  useState,
  useMemo,
  useCallback
} from 'react'
import { Users } from 'lucide-react'
import { searchEmojis } from '../utils/emojiSearch'
import './MentionInput.css'
import Avatar from './Avatar'

const ROOM_TAGS = [
  { name: 'all', hint: 'Everyone in the room' },
  { name: 'here', hint: 'Everyone online now' }
]

const MentionInput = forwardRef(
  ({ value, onChange, onKeyPress, onUpFromTop, placeholder, users, currentUserId, canTagRoom }, ref) => {
    const [showSuggestions, setShowSuggestions] = useState(false)
    const [suggestions, setSuggestions] = useState([])
    const [selectedIndex, setSelectedIndex] = useState(0)
    // Where the word that a suggestion replaces begins
    const [wordStart, setWordStart] = useState(null)
    const textareaRef = useRef(null)

    // Filter users (exclude current user) - memoized
    const availableUsers = useMemo(
      () => users.filter(u => u.id !== currentUserId),
      [users, currentUserId]
    )

    // Suggestions for the '@name' or ':emoji' being typed before the cursor
    const findSuggestions = textBeforeCursor => {
      const emoji = textBeforeCursor.match(/(?:^|\s):([\w+-]{2,20})$/)
      if (emoji) {
        return [
          textBeforeCursor.length - emoji[1].length - 1,
          searchEmojis(emoji[1]).map(({ id, native }) => ({ key: id, text: native, emoji: native, label: `:${id}:` }))
        ]
      }

      // Not inside an email address
      const mention = textBeforeCursor.match(/(?<![\w.])@(\w{0,20})$/)
      if (!mention) return [0, []]
      const query = mention[1].toLowerCase()
      return [
        mention.index,
        [
          ...(canTagRoom ? ROOM_TAGS : [])
            .filter(tag => tag.name.startsWith(query))
            .map(tag => ({ key: tag.name, text: '@' + tag.name, label: '@' + tag.name, hint: tag.hint })),
          ...availableUsers
            .filter(user => [user.username, user.display_name].some(name => name?.toLowerCase().startsWith(query)))
            .map(user => ({
              key: user.id,
              text: '@' + user.username,
              label: '@' + user.username,
              hint: user.display_name !== user.username && user.display_name,
              user
            }))
        ].slice(0, 5)
      ]
    }

    // Debounced, so fast typing does not search on every key
    useEffect(() => {
      const timeout = setTimeout(() => {
        const textarea = textareaRef.current
        if (!textarea) return
        const [start, found] = findSuggestions(value.substring(0, textarea.selectionStart))
        setWordStart(start)
        setSuggestions(found)
        setSelectedIndex(0)
        setShowSuggestions(found.length > 0)
      }, 150)
      return () => clearTimeout(timeout)
    }, [value, availableUsers, canTagRoom])

    // As tall as the text, up to the limit in the stylesheet. The placeholder changes when a chat opens.
    // Before that the box is hidden and has no height to measure.
    const fitText = useCallback(() => {
      const textarea = textareaRef.current
      textarea.style.height = 'auto'
      if (!textarea.scrollHeight) return
      const border = textarea.offsetHeight - textarea.clientHeight
      textarea.style.height = `${textarea.scrollHeight + border}px`
    }, [])
    useLayoutEffect(fitText, [value, placeholder])

    // A new width wraps the text differently
    useEffect(() => {
      const textarea = textareaRef.current
      let width = textarea.offsetWidth
      const observer = new ResizeObserver(() => {
        if (textarea.offsetWidth === width) return
        width = textarea.offsetWidth
        if (width) fitText() // Not while it is hidden or being removed
      })
      observer.observe(textarea)
      return () => observer.disconnect()
    }, [])

    const insertSuggestion = useCallback(
      ({ text }) => {
        const textarea = textareaRef.current
        if (!textarea) return

        const before = value.substring(0, wordStart)
        const after = value.substring(textarea.selectionStart)

        onChange({ target: { value: `${before}${text} ${after}` } })
        setShowSuggestions(false)

        setTimeout(() => {
          const cursor = wordStart + text.length + 1
          textarea.setSelectionRange(cursor, cursor)
          focusInput()
        }, 0)
      },
      [value, wordStart, onChange]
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
            insertSuggestion(suggestions[selectedIndex])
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
      [showSuggestions, suggestions, selectedIndex, insertSuggestion, onKeyPress, onUpFromTop, value]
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
            {suggestions.map((suggestion, index) => (
              <div
                key={suggestion.key}
                className={`mention-suggestion ${
                  index === selectedIndex ? 'selected' : ''
                }`}
                onClick={() => insertSuggestion(suggestion)}
                onMouseDown={e => e.preventDefault()}
              >
                {suggestion.user ? (
                  <Avatar
                    avatarUrl={suggestion.user.avatar_url}
                    username={suggestion.user.username}
                    size='tiny'
                  />
                ) : (
                  <span className='mention-icon'>{suggestion.emoji ?? <Users size={18} />}</span>
                )}
                <span className='mention-username'>
                  {suggestion.label}
                  {suggestion.hint && <small>{suggestion.hint}</small>}
                </span>
                {suggestion.user?.is_online && <span className='mention-online-dot'></span>}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }
)

export default MentionInput
