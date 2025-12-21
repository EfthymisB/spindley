import React, { useState, useEffect, useRef } from 'react'
import io from 'socket.io-client'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { getMessages, markRoomAsRead, getAllUsersStatus } from '../services/api'
import VoiceCall from './VoiceCall'
import RoomList from './RoomList'
import formatDate, { parseEmojis } from './Utils'
import './Chat.css'

function Chat ({ username, userId, token, onLogout }) {
  const [messages, setMessages] = useState([])
  const [inputMessage, setInputMessage] = useState('')
  const [allUsers, setAllUsers] = useState([])
  const [socket, setSocket] = useState(null)
  const [loading, setLoading] = useState(true)
  const [currentRoom, setCurrentRoom] = useState('general')
  const [currentRoomDisplay, setCurrentRoomDisplay] = useState('general')
  const [lastReadMessageId, setLastReadMessageId] = useState(null)
  const messagesEndRef = useRef(null)
  const roomListRef = useRef(null)

  useEffect(() => {
    loadAllUsers()

    // Detect environment
    const isDevelopment = window.location.hostname === 'localhost'
    const socketUrl = isDevelopment
      ? 'http://localhost:8000'
      : window.location.hostname

    // Connect to Socket.IO
    const newSocket = io(socketUrl, {
      auth: { token },
      transports: ['websocket', 'polling'], // Prefer WebSocket
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    })

    newSocket.on('connect', () => {
      console.log('Connected to server')
      newSocket.emit('join_room', { username, user_id: userId })
    })

    newSocket.on('new_message', data => {
      console.log('New message received:', data)

      // Check if message is for current room using closure
      // Note: This will use the currentRoom value at the time of connection
      // We'll handle this differently below
      if (roomListRef.current) {
        roomListRef.current.loadRooms()
      }
    })

    newSocket.on('users_updated', data => {
      console.log('Users updated:', data)
      setAllUsers(data.users)
    })

    newSocket.on('connect_error', error => {
      console.error('Socket connection error:', error)
    })

    newSocket.on('disconnect', reason => {
      console.log('Disconnected:', reason)
    })

    setSocket(newSocket)

    return () => {
      console.log('🔌 Cleaning up socket connection')
      newSocket.off('connect')
      newSocket.off('new_message')
      newSocket.off('users_updated')
      newSocket.off('connect_error')
      newSocket.off('disconnect')
      newSocket.close()
    }
  }, [username, userId, token])

  useEffect(() => {
    if (!socket) return

    const handleNewMessage = data => {
      console.log('New message received:', data)

      // Update messages if it's for the current room
      if (data.room === currentRoom) {
        setMessages(prev => {
          if (prev.some(msg => msg.id === data.id)) {
            return prev
          }
          return [...prev, data]
        })

        markRoomAsRead(currentRoom).catch(err =>
          console.error('Failed to mark as read:', err)
        )
      }

      // Always refresh room list
      if (roomListRef.current) {
        roomListRef.current.loadRooms()
      }
    }

    // Remove old listener and add new one with current room
    socket.off('new_message')
    socket.on('new_message', handleNewMessage)

    return () => {
      socket.off('new_message', handleNewMessage)
    }
  }, [socket, currentRoom])

  // Load messages when room changes
  useEffect(() => {
    loadMessages(currentRoom)
  }, [currentRoom])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const loadAllUsers = async () => {
    try {
      const response = await getAllUsersStatus()
      setAllUsers(response.data)
    } catch (err) {
      console.error('Failed to load users:', err)
    }
  }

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
    // loadMessages will be called by useEffect when currentRoom changes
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

  // Get online count
  const onlineCount = allUsers.filter(user => user.is_online).length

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
        <h4>
          Users ({onlineCount}/{allUsers.length} online)
        </h4>
        <div className='online-users'>
          {allUsers
            .sort((a, b) => {
              // Sort: online first, then alphabetically
              if (a.is_online === b.is_online) {
                return a.username.localeCompare(b.username)
              }
              return a.is_online ? -1 : 1
            })
            .map(user => (
              <div key={user.id} className='user-item'>
                <span
                  className={`status-dot ${
                    user.is_online ? 'online' : 'offline'
                  }`}
                  title={user.is_online ? 'Online' : 'Offline'}
                ></span>
                <span className={user.is_online ? '' : 'offline-username'}>
                  {user.username === username
                    ? `${user.username} (you)`
                    : user.username}
                </span>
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
