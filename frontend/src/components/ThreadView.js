import React, { useState, useEffect, useRef, useCallback } from 'react'
import { X, MessageSquare, Send, Loader } from 'lucide-react'
import { getThreadMessages } from '../services/api'
import cryptoService from '../services/crypto'
import ChatMessageItem from './ChatMessageItem'
import Avatar from './Avatar'
import ProcessContent from './MentionUtils'
import './ThreadView.css'
import ChatInput from './ChatInput'

function ThreadView ({
  parentMessage,
  currentRoom,
  currentRoomData,
  userId,
  username,
  allUsers,
  socket,
  onClose
}) {
  const [threadMessages, setThreadMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [inputMessage, setInputMessage] = useState('')
  const [sending, setSending] = useState(false)
  const messagesEndRef = useRef(null)
  const inputRef = useRef(null)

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

  const handleSend = useCallback(
    async e => {
      e?.preventDefault()

      if (!inputMessage.trim() || sending) return

      const messageContent = inputMessage.trim()
      setInputMessage('')
      setSending(true)

      try {
        // Encrypt message
        const encryptedContent = await cryptoService.encryptForGroup(
          messageContent,
          currentRoom
        )

        // Send via Socket.IO with thread_id
        socket.emit('send_message', {
          content: encryptedContent,
          room: currentRoom,
          message_type: 'text',
          thread_id: parentMessage.id,
          client_message_id: `temp_${Date.now()}`
        })
      } catch (err) {
        console.error('Failed to send thread message:', err)
        setInputMessage(messageContent) // Restore message on error
      } finally {
        setSending(false)
      }
    },
    [inputMessage, sending, socket, currentRoom, parentMessage?.id]
  )

  const handleKeyPress = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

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

      {/* Thread Input */}
      <div className='thread-input-container'>
        <form onSubmit={handleSend} className='thread-input-form'>
          <input
            ref={inputRef}
            type='text'
            value={inputMessage}
            onChange={e => setInputMessage(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder={`Reply to ${parentMessage.sender_username}...`}
            className='thread-input'
            disabled={sending}
          />
          <button
            type='submit'
            className='thread-send-btn'
            disabled={!inputMessage.trim() || sending}
          >
            {sending ? (
              <Loader size={18} className='spinning' />
            ) : (
              <Send size={18} />
            )}
          </button>
        </form>
      </div>
    </div>
  )
}

export default ThreadView
