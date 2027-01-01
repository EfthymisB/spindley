import React, {
  useRef,
  forwardRef,
  useImperativeHandle,
  useState,
  useEffect,
  useCallback,
  useMemo
} from 'react'
import { Mic, Send, Plus, X, Pencil, Reply } from 'lucide-react'
import { v4 as uuidv4 } from 'uuid'
import debounce from 'lodash.debounce'
import GifAndEmojiPicker from './GifAndEmpjiPicker'
import MediaUpload from './MediaUpload'
import MentionInput from './MentionInput'
import VoiceMemoRecorder from './VoiceMemoRecorder'
import PollButton from './PollButton'
import PollCreator from './PollCreator'
import ConfirmModal from './ConfirmModal'
import Utils from './Utils'
import cryptoService from '../services/crypto'
import { parseMentions } from './MentionUtils'
import {
  editMessage as editMessageAPI,
  uploadMedia,
  uploadVoiceMemo
} from '../services/api'
import compressMedia from '../utils/compressMedia'
import { useName } from '../utils/people'
import generateThumbnailAndGetMetadata from '../utils/imageUtils'

const ChatInput = React.memo(
  forwardRef(function ChatInput (
    {
      currentRoom,
      currentRoomData,
      socket,
      userId,
      username,
      userInfo,
      allUsers,
      mediaTypes,
      setToast,
      messagesEndRef,
      roomKeyVersion, // Of the current key, which it makes when there is none
      onMessageSent, // Callback when message is sent (for optimistic updates)
      members = [], // Of the room, for @all and @here
      messages = [], // Arrow up edits the latest of our own
      threadId = null // Optional: if sending to a thread
    },
    ref
  ) {
    // Only people in this room can be tagged
    const roomUsers = useMemo(
      () => allUsers.filter(user => members.some(member => member.id === user.id)),
      [allUsers, members]
    )
    const name = useName()
    // Input state
    const [inputMessage, setInputMessage] = useState('')
    const sendingRef = useRef(false) // The first message waits for a key. Enter must not send it twice
    const [replyingTo, setReplyingTo] = useState(null)
    const [editingMessage, setEditingMessage] = useState(null)
    // Message to edit next, while asking what to do with the changes to this one
    const [nextEdit, setNextEdit] = useState(null)
    const [showInputActions, setShowInputActions] = useState(false)
    // Too narrow for the options beside the text field, as on phones and in threads
    const [compact, setCompact] = useState(() => window.innerWidth < 560)
    const watchWidth = useCallback(area => {
      const measure = () => area.offsetWidth && setCompact(area.offsetWidth < 560)
      measure()
      const observer = new ResizeObserver(measure)
      observer.observe(area)
      return () => observer.disconnect()
    }, [])
    const [showPollCreator, setShowPollCreator] = useState(false)
    // Chats and threads with a voice memo being recorded or waiting to be sent
    const [memoPlaces, setMemoPlaces] = useState([])
    const place = `${currentRoom}/${threadId || ''}`
    const refocusRef = useRef(false)

    // Refs
    const mentionInputRef = useRef(null)
    const mediaUploadRef = useRef(null)
    const inputActionsRef = useRef(null)
    const typingTimeoutRef = useRef(null)

    // Expose methods to parent
    useImperativeHandle(ref, () => ({
      mediaUploadRef,
      setReplyingTo,
      setEditingMessage,
      setInputMessage,
      focusInput: () => {
        document.querySelector('.input-area textarea')?.focus()
      }
    }))

    // Edits and replies belong to the room they were started in
    useEffect(() => {
      setReplyingTo(null)
      setNextEdit(null)
      if (editingMessage) cancelEdit()
    }, [currentRoom])

    useEffect(() => {
      function handleClickOutsideInputActions (e) {
        setTimeout(() => {
          if (
            inputActionsRef.current &&
            !inputActionsRef.current.contains(e.target) &&
            !e.target.closest('.expand-input-actions-btn')
          ) {
            setShowInputActions(false)
          }
        }, 100)
      }

      if (!showInputActions) return

      const dismiss = event => {
        if (event.key === 'Escape' && !inputActionsRef.current?.querySelector('.emoji-picker-popup, .gif-picker-popup')) {
          setShowInputActions(false)
          inputActionsRef.current?.previousElementSibling?.focus()
        }
      }
      document.addEventListener('keydown', dismiss)
      document.addEventListener('click', handleClickOutsideInputActions)
      return () => {
        document.removeEventListener('keydown', dismiss)
        document.removeEventListener('click', handleClickOutsideInputActions)
      }
    }, [showInputActions])

    // Handle paste
    useEffect(() => {
      const handlePaste = async e => {
        // Only handle paste if we're in a room
        if (!currentRoom) return

        const items = e.clipboardData?.items
        if (!items) return

        for (let i = 0; i < items.length; i++) {
          const item = items[i]

          // Check if it's an image or video
          if (
            item.type.indexOf('image') !== -1 ||
            item.type.indexOf('video') !== -1
          ) {
            e.preventDefault()
            const file = item.getAsFile()

            if (file && mediaUploadRef.current) {
              mediaUploadRef.current.showPreview(file)
            }
          }
        }
      }

      document.addEventListener('paste', handlePaste)
      return () => document.removeEventListener('paste', handlePaste)
    }, [currentRoom])

    // Typing indicator
    const sendTypingIndicator = useCallback(
      debounce((isTyping, socket, currentRoom, username, userId) => {
        if (socket && currentRoom) {
          socket.emit('typing', {
            room: currentRoom,
            username: username,
            user_id: userId,
            is_typing: isTyping
          })
        }
      }, 500),
      []
    )

    // Handle input change
    const handleInputChange = useCallback(
      e => {
        const value = e.target.value
        setInputMessage(value)

        if (!currentRoom) return

        // Send typing indicator (debounced)
        if (value.trim()) {
          sendTypingIndicator(true, socket, currentRoom, username, userId)

          if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current)
          }

          typingTimeoutRef.current = setTimeout(() => {
            sendTypingIndicator(false, socket, currentRoom, username, userId)
          }, 3000)
        } else {
          sendTypingIndicator(false, socket, currentRoom, username, userId)
        }
      },
      [currentRoom, sendTypingIndicator, socket, username, userId]
    )

    // Handle key press
    const handleKeyPress = e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        sendMessage()
        return
      }
    }

    const startEditing = message => {
      setNextEdit(null)
      setEditingMessage(message)
      setInputMessage(message.content)
      mentionInputRef.current.focusEnd()
    }

    // Arrow up with no line above: edit our message before this one
    const handleUpFromTop = () => {
      if (!editingMessage && inputMessage) return
      const index = messages.findIndex(msg => msg.id === editingMessage?.id)
      const previous = (index < 0 ? messages : messages.slice(0, index)).findLast(
        msg =>
          typeof msg.id === 'number' && !msg.thread_id && Utils.canEditMessage(msg, userId)
      )
      if (!previous) return
      if (editingMessage && inputMessage !== editingMessage.content) setNextEdit(previous)
      else startEditing(previous)
    }

    // Handle emoji select
    const handleEmojiSelect = emoji => {
      if (mentionInputRef.current) {
        mentionInputRef.current.insertText(emoji)
      }
    }

    // Handle GIF select
    const handleGifSelect = async gifUrl => {
      if (socket) {
        let keyVersion
        try {
          keyVersion = await roomKeyVersion()
        } catch {
          setToast({ message: 'Failed to send GIF', type: 'error' })
          return
        }
        socket.emit('send_message', {
          key_version: keyVersion,
          content: '[GIF]',
          user_id: userId,
          room: currentRoom,
          message_type: 'gif',
          media_url: gifUrl,
          media_thumbnail_url: gifUrl,
          media_width: null,
          media_height: null,
          media_size: null,
          media_filename: 'giphy.gif',
          thread_id: threadId // Support threads
        })
      }
    }

    // Handle media send
    const handleSendMedia = async (original, { compress, onProgress, signal }) => {
      try {
        let compressed = compress && await compressMedia(original, onProgress, signal)
        if (signal.aborted) return
        onProgress(null)
        if (!compressed || ![...mediaTypes.image_types, ...mediaTypes.video_types].includes(compressed.type)) {
          compressed = null
        }
        const file = compressed || original
        const keyVersion = await roomKeyVersion()

        // Generate thumbnail before encryption
        const [thumbnailBlob, file_metadata] =
          await generateThumbnailAndGetMetadata(file, mediaTypes, 300, 1)

        // Encrypt media file before upload
        const encryptedBlob = await cryptoService.encryptBlob(file, currentRoom)

        // Create a new File object with encrypted content
        const encryptedFile = new File([encryptedBlob], 'file', {
          type: file.type
        })

        // Encrypt thumbnail if we have one
        let encryptedThumbnail = null
        if (thumbnailBlob) {
          const encryptedThumbnailBlob = await cryptoService.encryptBlob(
            thumbnailBlob,
            currentRoom
          )
          encryptedThumbnail = new File(
            [encryptedThumbnailBlob],
            'thumbnail',
            { type: 'image/jpeg' }
          )
        }

        const encryptedName = await cryptoService.encryptForGroup(file.name, currentRoom)

        let response
        try {
          response = await uploadMedia(
            currentRoom,
            encryptedFile,
            encryptedThumbnail,
            signal
          )
        } catch (err) {
          if (signal.aborted) return
          console.error('Failed to send media:', err)
          setToast({
            message: err.response?.data?.detail || 'Failed to send media',
            type: 'error'
          })
          return
        }

        if (socket) {
          socket.emit('send_message', {
            key_version: keyVersion,
            ...{
              content: response.data.media_type,
              user_id: userId,
              room: currentRoom,
              message_type: response.data.media_type,
              media_url: response.data.media_url,
              media_thumbnail_url: response.data.thumbnail_url,
              media_size: response.data.size,
              encrypted_filename: encryptedName,
              media_compressed: Boolean(compressed),
              thread_id: threadId // Support threads
            },
            ...file_metadata
          })
        }
      } catch (err) {
        console.error('Failed to send media:', err)
        setToast({
          message: err.response?.data?.detail || 'Failed to send media',
          type: 'error'
        })
      }
    }

    const closeVoiceMemo = closed => {
      setMemoPlaces(places => places.filter(place => place !== closed))
      // Back to typing, but without opening the phone keyboard
      refocusRef.current = closed === place && !window.matchMedia('(pointer: coarse)').matches
    }

    // Once the text field is back on screen
    useEffect(() => {
      if (refocusRef.current) mentionInputRef.current.focusInput()
      refocusRef.current = false
    }, [memoPlaces])

    // Handle voice memo send. Returns whether it was sent
    const handleSendVoiceMemo = async (audioBlob, duration) => {
      try {
        const keyVersion = await roomKeyVersion()
        // Encrypt voice memo before upload
        const encryptedBlob = await cryptoService.encryptBlob(
          audioBlob,
          currentRoom
        )

        const response = await uploadVoiceMemo(currentRoom, encryptedBlob)

        if (socket) {
          socket.emit('send_message', {
            key_version: keyVersion,
            content: `[Voice Memo ${duration}s]`,
            user_id: userId,
            room: currentRoom,
            message_type: 'voice_memo',
            voice_memo_url: response.data.url,
            voice_memo_duration: duration,
            thread_id: threadId // Support threads
          })
        }
        return true
      } catch (err) {
        console.error('Failed to send voice memo:', err)
        setToast({
          message: err.response?.data?.detail || 'Failed to send voice memo',
          type: 'error'
        })
        return false
      }
    }

    // Returns whether the edit was saved
    const saveEdit = async () => {
      if (!inputMessage.trim()) {
        setToast({ message: 'A message cannot be empty', type: 'info' })
        return false
      }
      try {
        const keyVersion = await roomKeyVersion()
        if (!cryptoService.groupKeys[currentRoom]) {
          throw new Error(
            `No encryption key available for room: ${currentRoom}`
          )
        }

        const encryptedContent = await cryptoService.encryptForGroup(
          inputMessage,
          currentRoom
        )

        await editMessageAPI(editingMessage.id, encryptedContent, keyVersion)
        setEditingMessage(null)
        setInputMessage('')
        return true
      } catch (err) {
        console.error('Failed to edit message:', err)
        setToast({
          message: err.response?.data?.detail || 'Failed to edit message',
          type: 'error'
        })
        return false
      }
    }

    // Send message
    const sendMessage = async () => {
      if (!socket || sendingRef.current) return

      const mediaUpload = mediaUploadRef?.current
      if (mediaUpload && mediaUpload.preview) {
        await mediaUpload.handleSend()
        return
      }

      if (!inputMessage.trim()) return

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
      }

      sendTypingIndicator(false, socket, currentRoom, username, userId)

      socket.emit('typing', {
        room: currentRoom,
        username: username,
        user_id: userId,
        is_typing: false
      })

      if (editingMessage) {
        await saveEdit()
        return
      }

      // Store plaintext for optimistic update
      const plaintextMessage = inputMessage

      // Optimistic UI update
      const clientMessageId = uuidv4()
      const optimisticMessage = {
        id: `temp-${clientMessageId}`,
        client_message_id: clientMessageId,
        content: plaintextMessage,
        sender_id: userId,
        sender_username: username,
        sender_avatar_url: userInfo.avatarUrl,
        timestamp: new Date().toISOString(),
        room: currentRoom,
        message_type: 'text',
        status: 'sending',
        mentioned_user_ids: [],
        reply_to_message_id: replyingTo?.id || null,
        reply_to: replyingTo,
        is_edited: false,
        edited_at: null,
        is_own: true,
        thread_id: threadId // Support threads
      }

      sendingRef.current = true
      setInputMessage('') // Now, or it would take what is typed while this waits for a key
      // Notify parent of optimistic message (only for main chat, not threads)
      if (onMessageSent && !threadId) {
        onMessageSent(optimisticMessage)
      }

      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 0)

      try {
        // Use shared key encryption for BOTH DMs and groups
        const keyVersion = await roomKeyVersion()
        if (!cryptoService.groupKeys[currentRoom]) {
          throw new Error(
            `No encryption key available for room: ${currentRoom}`
          )
        }

        const encryptedContent = await cryptoService.encryptForGroup(
          plaintextMessage,
          currentRoom
        )

        const { mentionedUserIds } = parseMentions(
          plaintextMessage,
          roomUsers,
          members.filter(member => member.id !== userId)
        )

        socket.emit('send_message', {
          key_version: keyVersion,
          content: encryptedContent,
          user_id: userId,
          room: currentRoom,
          mentioned_user_ids: mentionedUserIds,
          reply_to_message_id: replyingTo?.id || null,
          client_message_id: clientMessageId,
          thread_id: threadId // Support threads
        })

        setReplyingTo(current => current === replyingTo ? null : current)
      } catch (err) {
        console.error('❌ Encryption failed:', err)
        setInputMessage(typed => typed ? `${plaintextMessage}\n${typed}` : plaintextMessage)

        setToast({
          message: err.response?.data?.detail || 'Failed to send message',
          type: 'error'
        })

        // Notify parent to remove optimistic message
        if (onMessageSent && !threadId) {
          onMessageSent(null, clientMessageId) // null message = remove
        }
      } finally {
        sendingRef.current = false
      }
    }

    // Cancel reply
    const cancelReply = () => {
      setReplyingTo(null)
    }

    // Cancel edit
    const cancelEdit = () => {
      setEditingMessage(null)
      setInputMessage('')
    }

    // Toggle input actions
    const toggleShowInputActions = e => {
      e?.stopPropagation()
      setShowInputActions(!showInputActions)
    }

    // Preview media callback
    const handlePreviewMedia = () => {
      setShowInputActions(false)
      if (mentionInputRef.current) {
        mentionInputRef.current.focusInput()
      }
    }

    // Handle poll creation
    const handleCreatePoll = async pollData => {
      if (!socket) return

      try {
        const keyVersion = await roomKeyVersion()
        // Encrypt poll question and options only
        const pollContent = {
          question: pollData.question,
          options: pollData.options
        }
        const encryptedPollData = await cryptoService.encryptForGroup(
          JSON.stringify(pollContent),
          currentRoom
        )

        // Send poll with metadata for backend
        socket.emit('send_message', {
          key_version: keyVersion,
          content: encryptedPollData,
          user_id: userId,
          room: currentRoom,
          message_type: 'poll',
          thread_id: threadId,
          poll_metadata: {
            expires_at: pollData.expiresAt,
            allow_multiple: pollData.allowMultipleAnswers
          }
        })
      } catch (err) {
        console.error('Failed to create poll:', err)
        setToast({
          message: err.response?.data?.detail || 'Failed to create poll',
          type: 'error'
        })
      }
    }

    const currentRoomDisplay =
      currentRoomData?.display_name || currentRoom || 'room'

    if (userInfo.softBan) {
      return (
        <p className='soft-ban-notice' role='status'>
          An administrator has restricted your account. You can read, but not send messages or make calls.
        </p>
      )
    }

    return (
      <div className='input-area-container'>
        {/* Edit preview */}
        {editingMessage && (
          <div className='reply-preview'>
            <div className='reply-preview-content'>
              <div className='reply-preview-header'>
                <Pencil size={16} />
                <em>Editing message</em>
              </div>
              <div className='reply-preview-text'>{editingMessage.content}</div>
            </div>
            <button className='reply-preview-close' onClick={cancelEdit}>
              <X size={16} />
            </button>
          </div>
        )}

        {/* Reply preview */}
        {replyingTo && (
          <div className='reply-preview'>
            <div className='reply-preview-content'>
              <div className='reply-preview-header'>
                <Reply size={18} style={{ transform: 'scaleX(-1)' }} />
                <em>Replying to {replyingTo.sender_username === username ? 'yourself' : name(replyingTo.sender_username)}</em>
              </div>
              <div className='reply-preview-text'>
                {replyingTo.message_type === 'voice_memo'
                  ? '🎤 Voice memo'
                  : replyingTo.message_type === 'image'
                  ? '📷 Image'
                  : replyingTo.message_type === 'video'
                  ? '🎥 Video'
                  : replyingTo.content}
              </div>
            </div>
            <button className='reply-preview-close' onClick={cancelReply}>
              <X size={16} />
            </button>
          </div>
        )}

        <div className='input-area' ref={watchWidth}>
          {compact && (
            <button
              className={`expand-input-actions-btn ${
                showInputActions ? 'expanded' : ''
              }`}
              aria-label='Message options' aria-expanded={showInputActions}
              onClick={toggleShowInputActions}
            >
              <Plus size={22} />
            </button>
          )}

          <div
            className={`input-extra-actions-container ${compact ? 'floating' : ''} ${
              showInputActions ? 'expanded' : ''
            }`}
            ref={inputActionsRef}
          >
            <GifAndEmojiPicker
              onGifSelect={handleGifSelect}
              onEmojiSelect={handleEmojiSelect}
            />
            <MediaUpload
              ref={mediaUploadRef}
              onPreview={handlePreviewMedia}
              onSend={handleSendMedia}
              disabled={!socket}
            />
            <div className='input-action'>
              <button
                className='voice-memo-button'
                title='Record voice memo'
                onClick={() => { setShowInputActions(false); setMemoPlaces(places => [...places, place]) }}
                disabled={!socket}
              >
                <Mic size={18} />
              </button>
            </div>
            <PollButton
              onClick={() => { setShowInputActions(false); setShowPollCreator(true) }}
              disabled={!socket}
            />
          </div>

          <MentionInput
            ref={mentionInputRef}
            value={inputMessage}
            onChange={handleInputChange}
            onKeyPress={handleKeyPress}
            onUpFromTop={messages.length > 0 ? handleUpFromTop : undefined}
            placeholder={`Message ${currentRoomDisplay}...`}
            users={roomUsers}
            canTagRoom={Boolean(currentRoomData) && currentRoomData.room_type !== 'dm'}
            currentUserId={userId}
          />

          <button
            className='send-button' aria-label='Send message'
            onMouseDown={e => e.preventDefault()} // Keeps the phone keyboard open
            onClick={sendMessage}
            disabled={!inputMessage.trim()}
          >
            <Send size={20} />
          </button>

          {memoPlaces.map(memoPlace => (
            <VoiceMemoRecorder
              key={memoPlace}
              hidden={memoPlace !== place}
              onSend={handleSendVoiceMemo}
              onClose={() => closeVoiceMemo(memoPlace)}
              onError={message => setToast({ message, type: 'error' })}
            />
          ))}
        </div>

        {nextEdit && (
          <ConfirmModal
            title='Save your changes?'
            message='You changed this message. Save it before editing the previous one?'
            confirmText='Save'
            cancelText='Discard'
            onConfirm={async () => {
              const next = nextEdit
              setNextEdit(null)
              if (await saveEdit()) startEditing(next)
            }}
            onCancel={() => startEditing(nextEdit)}
            onClose={() => {
              setNextEdit(null)
              mentionInputRef.current.focusInput()
            }}
          />
        )}

        {showPollCreator && (
          <PollCreator
            onClose={() => setShowPollCreator(false)}
            onCreatePoll={handleCreatePoll}
          />
        )}
      </div>
    )
  })
)

export default ChatInput
