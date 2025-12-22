import React, { useState, useEffect, useRef, useCallback } from 'react'
import io from 'socket.io-client'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Users,
  LogOut,
  Send,
  Bell,
  BellOff,
  Hash,
  User as UserIcon,
  MessageCircle,
  MessageCircleOff
} from 'lucide-react'

import {
  getMessages,
  markRoomAsRead,
  getAllUsersStatus,
  uploadVoiceMemo,
  createDM
} from '../services/api'
import VoiceCall from './VoiceCall'
import RoomList from './RoomList'
import formatDate, { parseEmojis } from './Utils'
import VoiceMemoRecorder from './VoiceMemoRecorder'
import VoiceMemoPlayer from './VoiceMemoPlayer'
import './Chat.css'

function Chat ({ username, userId, token, onLogout }) {
  const [messages, setMessages] = useState([])
  const [inputMessage, setInputMessage] = useState('')
  const [allUsers, setAllUsers] = useState([])
  const [socket, setSocket] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMoreMessages, setHasMoreMessages] = useState(true)
  const [currentRoom, setCurrentRoom] = useState('general')
  const [currentRoomDisplay, setCurrentRoomDisplay] = useState('general')
  const [lastReadMessageId, setLastReadMessageId] = useState(null)
  const [typingUsers, setTypingUsers] = useState({})
  const [soundEnabled, setSoundEnabled] = useState(true)

  const messagesEndRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const roomListRef = useRef(null)
  const previousScrollHeightRef = useRef(0)
  const isInitialLoadRef = useRef(true)
  const notificationSoundRef = useRef(null)
  const isTypingRef = useRef(false)
  const typingTimeoutRef = useRef(null)

  // Initialize notification sound
  useEffect(() => {
    notificationSoundRef.current = new Audio('/message_received.mp3')
    notificationSoundRef.current.volume = 0.5 // 50% volume
  }, [])

  // Play notification sound - wrapped in useCallback
  const playNotificationSound = useCallback(() => {
    if (soundEnabled && notificationSoundRef.current) {
      notificationSoundRef.current.currentTime = 0
      notificationSoundRef.current.play().catch(err => {
        console.log('Could not play notification sound:', err)
      })
    }
  }, [soundEnabled])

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

    // Listen for typing events
    newSocket.on('user_typing', data => {
      console.log('User typing:', data)
      const { room, username: typingUsername, is_typing } = data

      setTypingUsers(prev => {
        const roomTyping = prev[room] || []

        if (is_typing) {
          // Add user if not already in list
          if (!roomTyping.includes(typingUsername)) {
            return { ...prev, [room]: [...roomTyping, typingUsername] }
          }
        } else {
          // Remove user from typing list
          return {
            ...prev,
            [room]: roomTyping.filter(u => u !== typingUsername)
          }
        }

        return prev
      })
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
      newSocket.off('user_typing')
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

        // Play sound if message is from someone else
        if (data.sender_id !== userId && !document.hasFocus()) {
          playNotificationSound()
        }
      } else {
        // Message in another room - always play sound (unless it's from you)
        if (data.sender_id !== userId) {
          playNotificationSound()
        }
      }

      // Clear typing indicator for this user
      setTypingUsers(prev => {
        const roomTyping = prev[data.room] || []
        return {
          ...prev,
          [data.room]: roomTyping.filter(u => u !== data.username)
        }
      })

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
  }, [socket, currentRoom, userId, playNotificationSound])

  // Load messages when room changes
  useEffect(() => {
    isInitialLoadRef.current = true
    setMessages([])
    setHasMoreMessages(true)
    loadMessages(currentRoom, null, true)
  }, [currentRoom])

  // Auto-scroll to bottom for new messages (but not when loading history)
  useEffect(() => {
    if (isInitialLoadRef.current && messages.length > 0) {
      // Scroll to bottom on initial load/room change
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'instant' })
        isInitialLoadRef.current = false
        // set focus on the message input
        const inputArea = document.querySelector('.input-area textarea')
        inputArea.focus()
      }, 0)
    } else if (messages.length > 0) {
      // Only auto-scroll if user is near the bottom
      const container = messagesContainerRef.current
      if (container) {
        const isNearBottom =
          container.scrollHeight -
            container.scrollTop -
            container.clientHeight <
          100

        if (isNearBottom) {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
        }
      }
    }
  }, [messages])

  // Scroll event handler for infinite scroll
  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container) return

    const handleScroll = () => {
      // Check if scrolled to top (with 50px threshold)
      if (container.scrollTop < 50 && !loadingMore && hasMoreMessages) {
        // Get the oldest message ID
        const oldestMessageId = messages.length > 0 ? messages[0].id : null
        if (oldestMessageId) {
          loadMoreMessages(oldestMessageId)
        }
      }
    }

    container.addEventListener('scroll', handleScroll)
    return () => container.removeEventListener('scroll', handleScroll)
  }, [messages, loadingMore, hasMoreMessages, currentRoom])

  // Get typing users for current room (excluding self) - MOVED HERE before useEffect
  const currentRoomTyping = (typingUsers[currentRoom] || []).filter(
    u => u !== username
  )

  // Auto-scroll when typing indicator appears
  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container) return

    // Check if user is near the bottom
    const isNearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight <
      150

    // If near bottom and someone starts typing, scroll to show indicator
    if (isNearBottom && currentRoomTyping.length > 0) {
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 100)
    }
  }, [currentRoomTyping.length]) // Watch the count, not the array itself

  const loadAllUsers = async () => {
    try {
      const response = await getAllUsersStatus()
      setAllUsers(response.data)
    } catch (err) {
      console.error('Failed to load users:', err)
    }
  }

  const loadMessages = async (
    room,
    beforeMessageId = null,
    isInitial = false
  ) => {
    try {
      if (isInitial) {
        setLoading(true)
      }

      const response = await getMessages(room, 25, beforeMessageId)
      console.log('Loaded messages:', response.data)

      if (isInitial) {
        setMessages(response.data.messages)
      } else {
        // Prepend older messages
        setMessages(prev => [...response.data.messages, ...prev])
      }

      setLastReadMessageId(response.data.last_read_message_id)
      setHasMoreMessages(response.data.messages.length === 25)

      if (isInitial) {
        await markRoomAsRead(room)
        if (roomListRef.current) {
          roomListRef.current.loadRooms()
        }
      }
    } catch (err) {
      console.error('Failed to load messages:', err)
      if (err.response?.status === 401) {
        alert('Session expired. Please login again.')
        localStorage.clear()
        window.location.reload()
      }
    } finally {
      if (isInitial) {
        setLoading(false)
      }
    }
  }

  // Load more messages - wrapped in useCallback
  const loadMoreMessages = useCallback(
    async beforeMessageId => {
      if (loadingMore) return

      setLoadingMore(true)
      const container = messagesContainerRef.current

      previousScrollHeightRef.current = container.scrollHeight

      try {
        const response = await getMessages(currentRoom, 25, beforeMessageId)
        console.log('Loaded more messages:', response.data.messages.length)

        if (response.data.messages.length > 0) {
          setMessages(prev => [...response.data.messages, ...prev])
          setHasMoreMessages(response.data.messages.length === 25)

          setTimeout(() => {
            const newScrollHeight = container.scrollHeight
            const heightDifference =
              newScrollHeight - previousScrollHeightRef.current
            container.scrollTop = heightDifference
          }, 0)
        } else {
          setHasMoreMessages(false)
        }
      } catch (err) {
        console.error('Failed to load more messages:', err)
      } finally {
        setLoadingMore(false)
      }
    },
    [currentRoom, loadingMore]
  )

  const handleSendVoiceMemo = async (audioBlob, duration) => {
    try {
      // Upload voice memo
      const response = await uploadVoiceMemo(currentRoom, audioBlob)

      // Send via socket
      if (socket) {
        socket.emit('send_message', {
          message: `[Voice Memo ${duration}s]`,
          user_id: userId,
          room: currentRoom,
          message_type: 'voice_memo',
          voice_memo_url: response.data.url,
          voice_memo_duration: duration
        })
      }
    } catch (err) {
      console.error('Failed to send voice memo:', err)
      alert('Failed to send voice memo')
    }
  }
  const handleUserClick = async clickedUserId => {
    // Don't allow clicking yourself
    if (clickedUserId === userId) return

    try {
      const response = await createDM(clickedUserId)

      // Refresh room list
      if (roomListRef.current) {
        await roomListRef.current.loadRooms()
      }

      // Switch to the DM
      handleRoomChange(response.data.name, response.data.display_name)
    } catch (err) {
      console.error('Failed to create DM:', err)
      alert('Failed to create direct message')
    }
  }

  const handleRoomChange = async (roomName, displayName) => {
    setCurrentRoom(roomName)
    setCurrentRoomDisplay(displayName)
  }

  // Handle typing indicator
  const handleTyping = () => {
    if (!socket) return

    // Emit "typing" only once when typing starts
    if (!isTypingRef.current) {
      socket.emit('typing', {
        room: currentRoom,
        username: username,
        user_id: userId,
        is_typing: true
      })
      isTypingRef.current = true
    }

    // Clear previous timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }

    // Set timeout to stop typing after 2 seconds of inactivity
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('typing', {
        room: currentRoom,
        username: username,
        user_id: userId,
        is_typing: false
      })
      isTypingRef.current = false
      typingTimeoutRef.current = null
    }, 2000)
  }

  const sendMessage = () => {
    if (inputMessage.trim() && socket) {
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
      }
      socket.emit('typing', {
        room: currentRoom,
        username: username,
        user_id: userId,
        is_typing: false
      })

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

  const handleInputChange = e => {
    setInputMessage(e.target.value)
    handleTyping()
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
              <LogOut size={16} style={{ verticalAlign: 'middle' }} />
            </button>
          </div>
        </div>
        <h4>
          <Users
            size={18}
            style={{
              marginRight: '0.5rem',
              marginLeft: '0.5rem',
              verticalAlign: 'middle'
            }}
          />
          {onlineCount}/{allUsers.length} online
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
              <div
                key={user.id}
                className={`user-item ${user.id !== userId ? 'clickable' : ''}`}
                onClick={() => handleUserClick(user.id)}
                // style={{ cursor: user.id !== userId ? 'pointer' : 'default' }}
                title={user.id !== userId ? `Message ${user.username}` : ''}
              >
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

        {/* Sound toggle */}
        <div className='sound-toggle'>
          <label>
            <input
              type='checkbox'
              checked={soundEnabled}
              onChange={e => setSoundEnabled(e.target.checked)}
            />
            {soundEnabled ? <Bell size={16} /> : <BellOff size={16} />} Sound
            notifications
          </label>
        </div>
      </div>

      <div className='chat-main'>
        <div className='chat-header'>
          <div>
            <h2>
              {currentRoom === 'general' ? (
                <Hash
                  size={24}
                  style={{ marginRight: '0.5rem', verticalAlign: 'middle' }}
                />
              ) : (
                <UserIcon
                  size={24}
                  style={{ marginRight: '0.5rem', verticalAlign: 'middle' }}
                />
              )}
              {currentRoomDisplay}
            </h2>
            {currentRoomTyping.length > 0 && (
              <div className='typing-indicator-header'>
                {currentRoomTyping.length === 1
                  ? `${currentRoomTyping[0]} is typing...`
                  : currentRoomTyping.length === 2
                  ? `${currentRoomTyping[0]} and ${currentRoomTyping[1]} are typing...`
                  : `${currentRoomTyping.length} people are typing...`}
              </div>
            )}
          </div>
          <span className='message-count'>
            {messages.length} message{messages.length !== 1 ? 's' : ''}
            {!hasMoreMessages && messages.length > 0 && ' (all loaded)'}
          </span>
        </div>

        <div className='messages' ref={messagesContainerRef}>
          {loadingMore && (
            <div className='loading-more'>
              <span className='loading-spinner'>⏳</span>
              Loading older messages...
            </div>
          )}

          {!hasMoreMessages && messages.length > 0 && (
            <div className='no-more-messages'>
              <MessageCircle
                size={16}
                style={{ verticalAlign: 'middle', paddingRight: '0.5rem' }}
              />
              Beginning of conversation
            </div>
          )}

          {messages.length === 0 ? (
            <div className='no-messages'>
              <MessageCircleOff
                size={16}
                style={{ verticalAlign: 'middle', paddingRight: '0.5rem' }}
              />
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
                    {msg.message_type === 'voice_memo' ? (
                      <VoiceMemoPlayer
                        voiceMemoUrl={msg.voice_memo_url}
                        duration={msg.voice_memo_duration}
                        isOwnMessage={msg.sender_id === userId}
                      />
                    ) : (
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {parseEmojis(msg.message || msg.content)}
                      </ReactMarkdown>
                    )}
                  </div>
                </div>
              </React.Fragment>
            ))
          )}

          {/* Typing indicator in messages */}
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

          <div ref={messagesEndRef} />
        </div>

        <div className='input-area'>
          <VoiceMemoRecorder onSend={handleSendVoiceMemo} disabled={!socket} />
          <textarea
            value={inputMessage}
            onChange={handleInputChange}
            onKeyPress={handleKeyPress}
            placeholder={`Message ${currentRoomDisplay}...`}
            rows='1'
          />
          <button
            className='send-button'
            onClick={sendMessage}
            disabled={!inputMessage.trim()}
          >
            <Send
              size={18}
              style={{ verticalAlign: 'middle', padding: '0.5rem' }}
            />
          </button>
        </div>
      </div>
    </div>
  )
}

export default Chat
