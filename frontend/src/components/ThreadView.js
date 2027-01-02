import React, { useState, useEffect, useRef } from 'react'
import { X, MessageSquare, Loader } from 'lucide-react'
import './ThreadView.css'

import { getThreadMessages } from '../services/api'

import Avatar from './Avatar'
import ChatInput from './ChatInput'
import ChatMessages from './ChatMessages'
import ChatMessageItem from './ChatMessageItem'
import Days from './Days'
import ImageViewer from './ImageViewer'
import { useStickToBottom } from '../utils/useStickToBottom'
import { useStacks } from '../utils/photoStacks'
import cryptoService from '../services/crypto'
import ProcessContent from './MentionUtils'
import { useName } from '../utils/people'
import Utils from './Utils'

function ThreadView ({
  parentMessage,
  currentRoom,
  currentRoomData,
  members,
  userId,
  username,
  userInfo,
  allUsers,
  mediaTypes,
  setToast,
  socket,
  roomKeyVersion,
  onShowPerson,
  onClose
}) {
  const name = useName()
  const [threadMessages, setThreadMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [viewedImageId, setViewedImageId] = useState(null)
  const messagesEndRef = useRef(null)
  const listRef = useRef(null)
  const contentRef = useStickToBottom(listRef, parentMessage?.id)
  const { entries, rows, toggleStack } = useStacks(threadMessages)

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

    const handleStarred = data => {
      setThreadMessages(prev => prev.map(msg =>
        msg.id === data.message_id ? { ...msg, is_starred: data.starred } : msg
      ))
    }

    const handleDelivered = ({ message_ids: ids }) => {
      setThreadMessages(prev => prev.map(msg =>
        ids.includes(msg.id) && msg.status === 'sent' ? { ...msg, status: 'delivered' } : msg
      ))
    }

    socket.on('new_message', handleNewMessage)
    socket.on('message_delivered', handleDelivered)
    socket.on('message_starred', handleStarred)

    return () => {
      socket.off('message_starred', handleStarred)
      socket.off('message_delivered', handleDelivered)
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
        <button className='thread-close' aria-label='Close thread' onClick={onClose}>
          <X size={20} />
        </button>
      </div>

      {/* Parent Message */}
      <div className='thread-parent-message'>
        <div className='thread-parent-header'>
          <button type='button' className='person-button' title={`About ${name(parentMessage.sender_username)}`}
            aria-label={`About ${name(parentMessage.sender_username)}`} disabled={parentMessage.sender_id === userId}
            onClick={() => onShowPerson(parentMessage.sender_id)}>
            <Avatar
              username={parentMessage.sender_username}
              size='large'
              avatarUrl={parentMessage.sender_avatar_url}
            />
          </button>
          <div className='thread-parent-info'>
            <button type='button' className='person-button thread-parent-username' disabled={parentMessage.sender_id === userId}
              onClick={() => onShowPerson(parentMessage.sender_id)}>
              {name(parentMessage.sender_username)}
            </button>
            <span className='thread-parent-time'>
              {Utils.formatDateTime(parentMessage.timestamp)}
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
      <div className='thread-messages' ref={listRef}>
        <div className='thread-messages-content' ref={contentRef}>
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
            <Days entries={entries}>{({ msg, photos, opened }, index) => (
              <div key={msg.id} className='thread-message-item'>
                <ChatMessageItem
                  msg={msg}
                  photos={photos}
                  opened={opened}
                  onToggleStack={toggleStack}
                  index={index}
                  messages={rows}
                  currentRoomData={currentRoomData}
                  userId={userId}
                  username={username}
                  allUsers={allUsers}
                  onViewImage={setViewedImageId}
                  onShowPerson={onShowPerson}
                  setToast={setToast}
                  onEdit={() => {}} // Not implemented in thread for simplicity
                  onDelete={() => {}} // Not implemented in thread
                />
              </div>
            )}</Days>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {viewedImageId && (
        <ImageViewer
          messages={threadMessages}
          openedId={viewedImageId}
          onClose={() => setViewedImageId(null)}
        />
      )}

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
        roomKeyVersion={roomKeyVersion}
        threadId={parentMessage.id}
        members={members}
      />
    </div>
  )
}

export default ThreadView
