import React, { useEffect, useState } from 'react'
import {
  LoaderCircle,
  MessageCircle,
  MessageCircleOff,
  Upload
} from 'lucide-react'

import { getMediaTypes } from '../services/api'

import ChatMessageItem from './ChatMessageItem'

var USER_NAME_COLOURS = [
  'hsl(200, 70%, 40%)',
  'hsl(150, 70%, 40%)',
  'hsl(50, 70%, 40%)',
  'hsl(20, 70%, 40%)',
  'hsl(0, 70%, 40%)',
  'hsl(300, 70%, 40%)'
]

const ChatMessages = React.memo(
  ({
    messages,
    chatInputRef,
    loadingMoreRef,
    hasMoreMessages,
    currentRoomData,
    userId,
    username,
    allUsers,
    lastReadMessageId,
    // typingUsers,
    currentRoom,
    onStartThread,
    onOpenThread,
    messagesEndRef,
    messagesContainerRef,
    socket,
    setToast
  }) => {
    const [typingUsers, setTypingUsers] = useState({})
    const [dragActive, setDragActive] = useState(false)
    const [mediaTypes, setMediaTypes] = useState([])
    const [colourPerUserID, setColourPerUserID] = useState({})

    const currentRoomTyping = (typingUsers[currentRoom] || []).filter(
      u => u !== username
    )

    // Filter out thread messages (messages with thread_id) from main chat
    const mainChatMessages = messages.filter(msg => !msg.thread_id)

    useEffect(() => {
      const uniqueUserIDs = [
        ...new Set(messages.map(msg => msg.sender_id)).difference(
          new Set([userId])
        )
      ]
      if (
        colourPerUserID &&
        Object.keys(colourPerUserID).length === uniqueUserIDs.length &&
        uniqueUserIDs.every(id => colourPerUserID[id])
      ) {
        return
      }

      setColourPerUserID(
        uniqueUserIDs.reduce((acc, userID, i) => {
          acc[userID] = USER_NAME_COLOURS[i % USER_NAME_COLOURS.length]
          return acc
        }, {})
      )
    }, [messages])

    useEffect(() => {
      const initialise_data = async () => {
        const mediaTypes = await getMediaTypes()
        setMediaTypes(mediaTypes.data.env)
      }

      if (!socket) return

      socket.on('user_typing', data => {
        const { room, username: typingUsername, is_typing } = data

        setTypingUsers(prev => {
          const roomTyping = prev[room] || []

          if (is_typing) {
            if (!roomTyping.includes(typingUsername)) {
              return { ...prev, [room]: [...roomTyping, typingUsername] }
            }
          } else {
            return {
              ...prev,
              [room]: roomTyping.filter(u => u !== typingUsername)
            }
          }

          return prev
        })
      })

      initialise_data()

      return () => {
        socket.off('user_typing')
      }
    }, [])

    const handleDrag = e => {
      e.preventDefault()
      e.stopPropagation()

      if (e.type === 'dragenter' || e.type === 'dragover') {
        setDragActive(true)
      } else if (e.type === 'dragleave') {
        setDragActive(false)
      }
    }

    const handleDrop = async e => {
      e.preventDefault()
      e.stopPropagation()
      setDragActive(false)

      if (!currentRoom) return

      const files = e.dataTransfer?.files
      if (!files || files.length === 0) return

      // Handle multiple files
      for (let i = 0; i < files.length; i++) {
        const file = files[i]

        if (
          (mediaTypes.image_types.includes(file.type) ||
            mediaTypes.video_types.includes(file.type) ||
            mediaTypes.document_types.includes(file.type)) &&
          chatInputRef.current
        ) {
          chatInputRef.current.setShowInputActions(true)
          console.debug('🖼️ File dropped')
          chatInputRef.current.mediaUploadRef.current.showPreview(file)
        }
      }
    }

    const handleEditMessage = message => {
      if (chatInputRef.current) {
        chatInputRef.current.setEditingMessage(message)
        chatInputRef.current.setInputMessage(message.content)
        chatInputRef.current.focusInput()
      }
    }

    const handleReplyToMessage = message => {
      if (chatInputRef.current) {
        chatInputRef.current.setReplyingTo(message)
        chatInputRef.current.focusInput()
      }
    }

    return (
      <>
        <div
          className={`messages ${dragActive ? 'drag-active' : ''}`}
          ref={messagesContainerRef}
          onDragEnter={handleDrag}
          onDragLeave={handleDrag}
          onDragOver={handleDrag}
          onDrop={handleDrop}
        >
          {/* Drag and Drop overlay */}
          {dragActive && (
            <div className='drag-overlay'>
              <div className='drag-overlay-content'>
                <Upload size={48} />
                <p>Drop images or videos here</p>
              </div>
            </div>
          )}

          {/* Loading more indicator */}
          {loadingMoreRef.current && (
            <div className='loading-more'>
              <span className='loading-spinner'>
                <LoaderCircle size={26} />
              </span>
              Loading older messages...
            </div>
          )}

          {!hasMoreMessages && mainChatMessages.length > 0 && (
            <div className='no-more-messages'>
              <MessageCircle size={20} style={{ verticalAlign: 'middle' }} />
              <em> Beginning of conversation</em>
            </div>
          )}

          {mainChatMessages.length === 0 ? (
            <div className='no-messages'>
              <MessageCircleOff size={20} />
              <div> No messages yet. Start the conversation!</div>
            </div>
          ) : (
            mainChatMessages.map((msg, i) => (
              <ChatMessageItem
                key={msg.id || i}
                msg={msg}
                msg_user_color={colourPerUserID[msg.sender_id]}
                index={i}
                messages={mainChatMessages}
                currentRoomData={currentRoomData}
                userId={userId}
                username={username}
                allUsers={allUsers}
                lastReadMessageId={lastReadMessageId}
                onEdit={handleEditMessage}
                onReply={handleReplyToMessage}
                onStartThread={onStartThread}
                onOpenThread={onOpenThread}
                setToast={setToast}
                socket={socket}
                currentRoom={currentRoom}
              />
            ))
          )}

          <div ref={messagesEndRef} />
          <div id='media-preview-placeholder' />
        </div>
        {currentRoomTyping.length > 0 && (
          <div className='typing-indicator-message'>
            <div className='typing-dots'>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <span className='typing-text'>
              {currentRoomTyping.length === 1
                ? `${currentRoomTyping[0]} is typing`
                : currentRoomTyping.length === 2
                ? `${currentRoomTyping[0]} and ${currentRoomTyping[1]} are typing`
                : `${currentRoomTyping.length} people are typing`}
            </span>
          </div>
        )}
      </>
    )
  }
)

export default ChatMessages
