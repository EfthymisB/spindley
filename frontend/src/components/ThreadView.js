import React, { useState, useEffect, useRef } from 'react'
import { X, MessageSquare, Loader } from 'lucide-react'
import './ThreadView.css'

import { getThreadMessages } from '../services/api'

import Avatar from './Avatar'
import ChatInput from './ChatInput'
import ChatMessages from './ChatMessages'
import ChatMessageItem from './ChatMessageItem'
import cryptoService from '../services/crypto'
import ProcessContent from './MentionUtils'

function ThreadView ({
  parentMessage,
  currentRoom,
  currentRoomData,
  userId,
  username,
  userInfo,
  allUsers,
  mediaTypes,
  setToast,
  socket,
  onClose
}) {
  const [threadMessages, setThreadMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const messagesEndRef = useRef(null)

  // Scroll to bottom when new messages arrive
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  useEffect(() => {
    scrollToBottom()
  }, [threadMessages])

  // Load thread messages
  useEffect(() => {
    const loadThread = async () => {
      if (!parentMessage?.id) return

      try {
        setLoading(true)
        const response = await getThreadMessages(parentMessage.id)

        // Decrypt messages
        const decryptedMessages = await cryptoService.decryptGroupMessages(
          response.data.messages
        )

        setThreadMessages(decryptedMessages)
      } catch (err) {
        console.error('Failed to load thread:', err)
      } finally {
        setLoading(false)
      }
    }

    loadThread()
  }, [parentMessage?.id])

  // Listen for new thread messages via Socket.IO
  useEffect(() => {
    if (!socket) return

    const handleNewMessage = async data => {
      // Only add if it's for this thread
      if (data.thread_id === parentMessage?.id) {
        // Decrypt message
        const decrypted = await cryptoService.decryptGroupMessage(data)
        setThreadMessages(prev => [...prev, decrypted])
      }
    }

    socket.on('new_message', handleNewMessage)

    return () => {
      socket.off('new_message', handleNewMessage)
    }
  }, [socket, parentMessage?.id])

  if (!parentMessage) return null

  return (
    <div className='thread-view'>
      {/* Thread Header */}
      <div className='thread-header'>
        <div className='thread-header-content'>
          <MessageSquare size={20} />
          <div className='thread-header-text'>
            <h3>Thread</h3>
            <p>
              {parentMessage.thread_reply_count || 0}{' '}
              {parentMessage.thread_reply_count === 1 ? 'reply' : 'replies'}
            </p>
          </div>
        </div>
        <button className='thread-close' onClick={onClose}>
          <X size={20} />
        </button>
      </div>

      {/* Parent Message */}
      <div className='thread-parent-message'>
        <div className='thread-parent-header'>
          <Avatar
            username={parentMessage.sender_username}
            size='large'
            avatarUrl={parentMessage.sender_avatar_url}
          />
          <div className='thread-parent-info'>
            <span className='thread-parent-username'>
              {parentMessage.sender_username}
            </span>
            <span className='thread-parent-time'>
              {new Date(parentMessage.timestamp).toLocaleString()}
            </span>
          </div>
        </div>
        <div className='thread-parent-content'>
          <ProcessContent
            content={
              cryptoService.messageCache.get(parentMessage) ||
              parentMessage.content
            }
            allUsers={allUsers}
          />
        </div>
      </div>

      {/* Thread Messages */}
      <div className='thread-messages'>
        {loading ? (
          <div className='thread-loading'>
            <Loader size={24} className='spinning' />
            <p>Loading thread...</p>
          </div>
        ) : threadMessages.length === 0 ? (
          <div className='thread-empty'>
            <MessageSquare size={48} />
            <p>No replies yet</p>
            <span>Start the conversation!</span>
          </div>
        ) : (
          threadMessages.map((msg, index) => (
            <div key={msg.id} className='thread-message-item'>
              <ChatMessageItem
                msg={msg}
                index={index}
                messages={threadMessages}
                currentRoomData={currentRoomData}
                userId={userId}
                username={username}
                allUsers={allUsers}
                onEdit={() => {}} // Not implemented in thread for simplicity
                onReply={() => {}} // Not implemented in thread
                onDelete={() => {}} // Not implemented in thread
              />
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* <ChatMessages
        messages={threadMessages}
        loadingMoreRef={loadingMoreRef}
        chatInputRef={chatInputRef}
        hasMoreMessages={hasMoreMessages}
        currentRoomData={currentRoomData}
        userId={userId}
        username={username}
        allUsers={memoizedAllUsers}
        lastReadMessageId={lastReadMessageId}
        typingUsers={typingUsers}
        currentRoom={currentRoom}
        onStartThread={handleStartThread}
        onOpenThread={handleOpenThread}
        messagesEndRef={messagesEndRef}
        messagesContainerRef={messagesContainerRef}
        setToast={setToast}
      /> */}

      {/* Thread Input */}
      <ChatInput
        currentRoom={currentRoom}
        currentRoomData={currentRoomData}
        socket={socket}
        userId={userId}
        username={username}
        userInfo={userInfo}
        allUsers={allUsers}
        mediaTypes={mediaTypes}
        setToast={setToast}
        messagesEndRef={messagesEndRef}
        threadId={parentMessage.id}
      />
    </div>
  )
}

export default ThreadView
