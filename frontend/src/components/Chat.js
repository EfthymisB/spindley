import React, { useState, useEffect, useRef } from 'react'
import io from 'socket.io-client'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { getMessages, markRoomAsRead } from '../services/api'
import VoiceCall from './VoiceCall'
import RoomList from './RoomList'
import formatDate, { parseEmojis } from './Utils'
import './Chat.css'

function Chat ({ username, userId, token, onLogout }) {
  const [messages, setMessages] = useState([])
  const [inputMessage, setInputMessage] = useState('')
  const [onlineUsers, setOnlineUsers] = useState([])
  const [socket, setSocket] = useState(null)
  const [loading, setLoading] = useState(true)
  const [currentRoom, setCurrentRoom] = useState('general')
  const [currentRoomDisplay, setCurrentRoomDisplay] = useState('general')
  const [lastReadMessageId, setLastReadMessageId] = useState(null)
  const messagesEndRef = useRef(null)
  const roomListRef = useRef(null)

  useEffect(() => {
    loadMessages(currentRoom)

    // Connect to Socket.IO
    const newSocket = io('http://localhost:8000', {
      auth: { token }
    })

    newSocket.on('connect', () => {
      console.log('Connected to server')
      newSocket.emit('join_room', { username, user_id: userId })
    })

    newSocket.on('new_message', data => {
      console.log('New message received:', data)

      // If message is for current room, add it to messages
      if (data.room === currentRoom) {
        setMessages(prev => {
          // Prevent duplicates by checking if message ID already exists
          if (prev.some(msg => msg.id === data.id)) {
            return prev
          }
          return [...prev, data]
        })

        // Mark as read since we're viewing this room
        markRoomAsRead(currentRoom).catch(err =>
          console.error('Failed to mark as read:', err)
        )
      }

      // Always refresh room list to update unread counts
      if (roomListRef.current) {
        roomListRef.current.loadRooms()
      }
    })

    newSocket.on('user_joined', data => {
      console.log('User joined:', data)
      setOnlineUsers(data.online_users)
    })

    newSocket.on('user_left', data => {
      console.log('User left:', data)
      setOnlineUsers(data.online_users)
    })

    newSocket.on('connect_error', error => {
      console.error('Socket connection error:', error)
    })

    setSocket(newSocket)

    return () => {
      console.log('Disconnecting socket')
      newSocket.close()
    }
  }, [username, userId, token, currentRoom])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const loadMessages = async room => {
    try {
      setLoading(true)
      const response = await getMessages(room)
      console.log('Loaded messages:', response.data)
      setMessages(response.data.messages)
      setLastReadMessageId(response.data.last_read_message_id)

      // Mark room as read
      await markRoomAsRead(room)

      // Refresh room list to clear unread badge
      if (roomListRef.current) {
        roomListRef.current.loadRooms()
      }
    } catch (err) {
      console.error('Failed to load messages:', err)
      if (err.response?.status === 401) {
        alert('Session expired. Please login again.')
        localStorage.clear()
        window.location.reload()
      }
    } finally {
      setLoading(false)
    }
  }

  const handleRoomChange = async (roomName, displayName) => {
    setCurrentRoom(roomName)
    setCurrentRoomDisplay(displayName)
    await loadMessages(roomName)
  }

  const sendMessage = () => {
    if (inputMessage.trim() && socket) {
      socket.emit('send_message', {
        message: inputMessage,
        user_id: userId,
        room: currentRoom
      })
      setInputMessage('')
    }
  }

  const handleKeyPress = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  // Determine if we should show the "New Messages" divider
  const shouldShowNewMessagesDivider = currentIndex => {
    if (!lastReadMessageId) return false

    const currentMsg = messages[currentIndex]
    const previousMsg = currentIndex > 0 ? messages[currentIndex - 1] : null

    // Show divider if:
    // - Current message is after last read
    // - Previous message is before or equal to last read (or doesn't exist)
    // - Current message is not from the current user
    return (
      currentMsg.id > lastReadMessageId &&
      currentMsg.sender_id !== userId &&
      (!previousMsg || previousMsg.id <= lastReadMessageId)
    )
  }

  if (loading && messages.length === 0) {
    return (
      <div className='chat-container'>
        <div className='loading'>Loading messages...</div>
      </div>
    )
  }

  return (
    <div className='chat-container'>
      <div className='sidebar'>
        <h3>Chat App</h3>
        <div className='user-info'>
          <div className='user-info-header'>
            <p>
              Logged in as: <strong>{username}</strong>
            </p>
            <button onClick={onLogout} className='logout-button-inline'>
              Logout
            </button>
          </div>
        </div>
        <h4>Online ({onlineUsers.length})</h4>
        <div className='online-users'>
          {onlineUsers.map((user, i) => (
            <div key={i} className='user-item'>
              <span className='status-dot'></span>
              {user}
            </div>
          ))}
        </div>
        <RoomList
          ref={roomListRef}
          currentRoom={currentRoom}
          onRoomChange={handleRoomChange}
          userId={userId}
        />
        {socket && (
          <VoiceCall socket={socket} username={username} userId={userId} />
        )}
      </div>

      <div className='chat-main'>
        <div className='chat-header'>
          <div>
            <h2>
              {currentRoom === 'general' ? '#' : ''}
              {currentRoomDisplay}
            </h2>
          </div>
          <span className='message-count'>{messages.length} messages</span>
        </div>

        <div className='messages'>
          {messages.length === 0 ? (
            <div className='no-messages'>
              No messages yet. Start the conversation!
            </div>
          ) : (
            messages.map((msg, i) => (
              <React.Fragment key={msg.id || i}>
                {shouldShowNewMessagesDivider(i) && (
                  <div className='new-messages-divider'>
                    <span className='divider-line left'></span>
                    <span className='divider-text'>New Messages</span>
                    <span className='divider-line right'></span>
                  </div>
                )}
                <div
                  className={`message ${
                    msg.sender_id === userId ? 'own-message' : ''
                  }`}
                >
                  <div className='message-header'>
                    <strong>{msg.sender_username || msg.username}</strong>
                    <span className='timestamp'>
                      {formatDate(new Date(msg.timestamp))}
                    </span>
                  </div>
                  <div className='message-content'>
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {parseEmojis(msg.message || msg.content)}
                    </ReactMarkdown>
                  </div>
                </div>
              </React.Fragment>
            ))
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className='input-area'>
          <textarea
            value={inputMessage}
            onChange={e => setInputMessage(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder={`Message ${currentRoomDisplay}...`}
            rows='1'
          />
          <button onClick={sendMessage} disabled={!inputMessage.trim()}>
            Send
          </button>
        </div>
      </div>
    </div>
  )
}

export default Chat
