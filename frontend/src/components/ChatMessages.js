import React, { useEffect, useState } from 'react'
import {
  ArrowDown,
  MessageCircle,
  MessageCircleOff,
  Upload
} from 'lucide-react'

import { getMediaTypes } from '../services/api'
import { SpindleySpinner } from '../motion/Loading'

import ChatMessageItem from './ChatMessageItem'
import Days from './Days'
import ImageViewer from './ImageViewer'
import { backgroundImage } from '../utils/backgrounds'
import { useStickToBottom } from '../utils/useStickToBottom'
import { useName } from '../utils/people'
import { useStacks } from '../utils/photoStacks'

const USER_NAME_COLOURS = [
  '#89ceff', '#72e2be', '#f8db80', '#ffb488', '#ff9ba8', '#e4a6ff'
]

const ChatMessages = React.memo(
  ({
    messages,
    chatInputRef,
    loadingOlder,
    hasMoreMessages,
    onLoadOlder,
    currentRoomData,
    background,
    userId,
    username,
    allUsers,
    lastReadMessageId,
    // typingUsers,
    currentRoom,
    onStartThread,
    onOpenThread,
    onShowPerson,
    messagesEndRef,
    messagesContainerRef,
    socket,
    setToast
  }) => {
    const [typingUsers, setTypingUsers] = useState({})
    const contentRef = useStickToBottom(messagesContainerRef, currentRoom)
    const [viewedImageId, setViewedImageId] = useState(null)
    const [scrolledUp, setScrolledUp] = useState(false)
    const [dragActive, setDragActive] = useState(false)
    const [mediaTypes, setMediaTypes] = useState([])
    const [colourPerUserID, setColourPerUserID] = useState({})

    const currentRoomTyping = (typingUsers[currentRoom] || []).filter(
      u => u !== username
    ).map(useName())

    // Filter out thread messages (messages with thread_id) from main chat
    const mainChatMessages = messages.filter(msg => !msg.thread_id)
    const { entries, rows, toggleStack } = useStacks(mainChatMessages)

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

    useEffect(() => {
      setViewedImageId(null)
      setScrolledUp(false)
    }, [currentRoom])

    const handleScroll = e => {
      const { scrollHeight, scrollTop, clientHeight } = e.currentTarget
      setScrolledUp(scrollHeight - scrollTop - clientHeight > 300)
    }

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

      const { image_types: images, video_types: videos, document_types: documents } = mediaTypes
      chatInputRef.current?.mediaUploadRef.current.addFiles(
        [...files].filter(file => [...images, ...videos, ...documents].includes(file.type)))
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
          className={`messages ${dragActive ? 'drag-active' : ''} ${background ? 'with-background' : ''}`}
          style={{ backgroundImage: backgroundImage(background) }}
          ref={messagesContainerRef}
          onScroll={handleScroll}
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
                <p>Drop photos, videos or files here</p>
              </div>
            </div>
          )}

          <div className='messages-content' ref={contentRef}>
            {/* Loading more indicator */}
            {loadingOlder && hasMoreMessages && (
              <div className='loading-more' role='status'>
                <SpindleySpinner size={20} />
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
              <Days entries={entries}>{({ msg, photos, opened }, i) => (
                <ChatMessageItem
                  key={msg.id || i}
                  msg={msg}
                  photos={photos}
                  opened={opened}
                  onToggleStack={toggleStack}
                  msg_user_color={colourPerUserID[msg.sender_id]}
                  index={i}
                  messages={rows}
                  currentRoomData={currentRoomData}
                  userId={userId}
                  username={username}
                  allUsers={allUsers}
                  lastReadMessageId={lastReadMessageId}
                  onEdit={handleEditMessage}
                  onReply={handleReplyToMessage}
                  onStartThread={onStartThread}
                  onOpenThread={onOpenThread}
                  onViewImage={setViewedImageId}
                  onShowPerson={onShowPerson}
                  setToast={setToast}
                  socket={socket}
                  currentRoom={currentRoom}
                />
              )}</Days>
            )}

            <div ref={messagesEndRef} />
          </div>
          <div id='media-preview-placeholder' />
        </div>
        {scrolledUp && (
          <div className='jump-to-bottom'>
            <button
              title='Jump to the latest message'
              onClick={() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })}
            >
              <ArrowDown size={20} />
            </button>
          </div>
        )}
        {viewedImageId && (
          <ImageViewer
            messages={mainChatMessages}
            openedId={viewedImageId}
            onClose={() => setViewedImageId(null)}
            hasOlder={hasMoreMessages}
            loadingOlder={loadingOlder}
            onLoadOlder={onLoadOlder}
          />
        )}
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
