import React, { useState, useEffect, useRef, useCallback } from 'react'
import io from 'socket.io-client'
import { v4 as uuidv4 } from 'uuid'

import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronLeft,
  Hash,
  ImagePlus,
  LoaderCircle,
  LogOut,
  Menu,
  MessageCircle,
  MessageCircleOff,
  PhoneOutgoing,
  Send,
  Settings,
  Upload,
  User as UserIcon,
  Users,
  UserMinus2,
  UserPlus2,
  X,
  Plus,
  Pencil
} from 'lucide-react'

import {
  createDM,
  editMessage,
  getActivityStats,
  getAllUsersStatus,
  getCurrentUser,
  getMessages,
  markMessagesAsRead,
  markRoomAsRead,
  toggleRoomMute,
  uploadMedia,
  uploadVoiceMemo
} from '../services/api'

import './Chat.css'
import ProcessContent, { parseMentions } from './MentionUtils'
import { uploadAvatar } from '../services/api'
import Avatar from './Avatar'
import AvatarUpload from './AvatarUpload'
import { deleteMessage } from '../services/api'
import formatDate, { parseEmojis } from './Utils'
import GifAndEmojiPicker from './GifAndEmpjiPicker'
import GroupVideoCall from './GroupVideoCall'
import MediaDisplay from './MediaDisplay'
import MediaUpload from './MediaUpload'
import MentionInput from './MentionInput'
import MessageActions from './MessageActions'
import Roadmap from './Roadmap'
import RoomList from './RoomList'
import RoomSettings from './RoomSettings'
import Toast from './Toast'
import VoiceCall from './VoiceCall'
import VoiceMemoPlayer from './VoiceMemoPlayer'
import VoiceMemoRecorder from './VoiceMemoRecorder'
import WelcomePage from './WelcomePage'

const MESSAGES_CHUNK_SIZE = 50
const TYPING_DEBOUNCE_TIME = 2000

function Chat ({ username, userId, token, onLogout }) {
  const [messages, setMessages] = useState([])
  const [inputMessage, setInputMessage] = useState('')
  const [allUsers, setAllUsers] = useState([])
  const [userInfo, setUserInfo] = useState({
    username,
    userId,
    avatarUrl: null
  })
  const [socket, setSocket] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMoreMessages, setHasMoreMessages] = useState(true)
  const [currentRoom, setCurrentRoom] = useState(null)
  const [currentRoomData, setCurrentRoomData] = useState(null)
  const [rooms, setRooms] = useState([])
  const [activityStats, setActivityStats] = useState(null)
  const [lastReadMessageId, setLastReadMessageId] = useState(null)
  const [typingUsers, setTypingUsers] = useState({})
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [currentRoomMuted, setCurrentRoomMuted] = useState(false)
  const [editingMessage, setEditingMessage] = useState(null)
  const [replyingTo, setReplyingTo] = useState(null)
  const [showRoomSettings, setShowRoomSettings] = useState(false)
  const [showRoomActions, setShowRoomActions] = useState(false)
  const [showInputActions, setShowInputActions] = useState(false)
  const [toast, setToast] = useState(null)
  const [dragActive, setDragActive] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [touchStart, setTouchStart] = useState(null)
  const [touchEnd, setTouchEnd] = useState(null)

  const mentionInputRef = useRef(null)
  const messagesEndRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const roomListRef = useRef(null)
  const voiceCallRef = useRef(null)
  const previousScrollHeightRef = useRef(0)
  const isInitialLoadRef = useRef(true)
  const notificationSoundRef = useRef(null)
  const isTypingRef = useRef(false)
  const typingTimeoutRef = useRef(null)
  const onlineUsersRef = useRef(null)
  const mediaUploadRef = useRef(null)
  const isLoadingUsersRef = useRef(false)
  const inputActionsRef = useRef(null)
  // Minimum swipe distance (in px)
  const minSwipeDistance = 150
  const leftEdgeThreshold = 40

  const onTouchStart = e => {
    setTouchEnd(null)
    setTouchStart(e.targetTouches[0].clientX)
  }

  const onTouchMove = e => {
    setTouchEnd(e.targetTouches[0].clientX)
  }

  const onTouchEnd = () => {
    if (!touchStart || !touchEnd) return

    const distance = touchStart - touchEnd
    const isLeftSwipe = distance > minSwipeDistance
    const isRightSwipe = distance < -minSwipeDistance
    const startedFromLeftEdge = touchStart <= leftEdgeThreshold

    if (isLeftSwipe && sidebarOpen) {
      // Swipe left to close sidebar
      setSidebarOpen(false)
    } else if (isRightSwipe && !sidebarOpen && startedFromLeftEdge) {
      // Swipe right to open sidebar
      setSidebarOpen(true)
    }
  }

  // Close sidebar when selecting a room on mobile
  const handleRoomChangeMobile = room => {
    console.log('👉 Selecting room:', room.roomName)
    handleRoomChange(room)
    // Close sidebar on mobile after selecting room
    if (window.innerWidth <= 768) {
      setSidebarOpen(false)
    }
  }

  // Auto-close sidebar on window resize
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth > 768) {
        setSidebarOpen(false)
      }
    }

    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Initialize notification sound
  useEffect(() => {
    notificationSoundRef.current = new Audio('/audio/message_received.mp3')
    notificationSoundRef.current.volume = 0.5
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

  const loadActivityStats = async () => {
    try {
      const response = await getActivityStats()
      setActivityStats(response.data)
    } catch (err) {
      console.error('Failed to load activity stats:', err)
    }
  }

  // Load all users function
  const loadAllUsers = useCallback(async () => {
    if (isLoadingUsersRef.current) {
      console.log('⏸️ Already loading users, skipping...')
      return
    }

    try {
      isLoadingUsersRef.current = true
      console.log('📥 Loading all users...')
      const response = await getAllUsersStatus()
      setAllUsers(response.data)
      console.log('✅ Users loaded:', response.data.length)
    } catch (err) {
      console.error('Failed to load users:', err)
    } finally {
      isLoadingUsersRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!socket) return

    const handleSlowModeLimit = data => {
      setToast({
        message: `Slow mode: Please wait ${data.remaining_seconds} more seconds before sending another message.`,
        type: 'warning'
      })
    }

    socket.on('slow_mode_limit', handleSlowModeLimit)

    return () => {
      socket.off('slow_mode_limit', handleSlowModeLimit)
    }
  }, [socket])

  useEffect(() => {
    if (!socket) return

    const handleRoomAvatarUpdated = data => {
      console.log('Room avatar updated:', data)

      // Refresh room list to show new avatar
      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    }

    socket.on('room_avatar_updated', handleRoomAvatarUpdated)

    return () => {
      socket.off('room_avatar_updated', handleRoomAvatarUpdated)
    }
  }, [socket])

  useEffect(() => {
    if (!socket) return

    const handleRoomDisplayNameUpdated = data => {
      console.log('Room display name updated:', data)

      // Update local rooms state
      setRooms(prev =>
        prev.map(r =>
          r.name === data.room_name
            ? { ...r, display_name: data.display_name }
            : r
        )
      )

      // Update current room display if it's the current room
      if (currentRoom === data.room_name) {
        currentRoomData.display_name = data.display_name
        // setCurrentRoomDisplay(data.display_name)
      }
    }

    socket.on('room_display_name_updated', handleRoomDisplayNameUpdated)

    return () => {
      socket.off('room_display_name_updated', handleRoomDisplayNameUpdated)
    }
  }, [socket, currentRoom, currentRoomData])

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
            console.log('📋 Image pasted:', file.name)
            mediaUploadRef.current.showPreview(file)
          }
        }
      }
    }

    document.addEventListener('paste', handlePaste)
    return () => document.removeEventListener('paste', handlePaste)
  }, [currentRoom])

  useEffect(() => {
    function handleClickOutsideInputActions (e) {
      setTimeout(() => {
        console.log(
          inputActionsRef.current.querySelector('.voice-memo-recording')
        )
        console.log(
          inputActionsRef.current.querySelector('.voice-memo-preview')
        )
        if (
          inputActionsRef.current &&
          !inputActionsRef.current.contains(e.target) &&
          // ensure we haven't clicked on 'voice-memo-recording' or 'voice-memo-preview'
          !inputActionsRef.current.querySelector('.voice-memo-recording') &&
          !inputActionsRef.current.querySelector('.voice-memo-preview')
        ) {
          setShowInputActions(false)
        }
      }, 100)
    }

    if (!showInputActions) return

    document.addEventListener('click', handleClickOutsideInputActions)
    return () => {
      document.removeEventListener('click', handleClickOutsideInputActions)
    }
  }, [showInputActions])

  // Handle drag and drop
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
        (file.type.startsWith('image/') || file.type.startsWith('video/')) &&
        mediaUploadRef.current
      ) {
        console.log('🖼️ File dropped:', file.name)
        mediaUploadRef.current.showPreview(file)
      }
    }
  }

  // Add useEffect to listen for room membership changes
  useEffect(() => {
    if (!socket) return

    const handleRoomMembershipChanged = data => {
      console.log('👥 Room membership changed:', data)

      // Check if this affects the current user
      const currentUsername = username // Your username

      if (data.username === currentUsername) {
        // This user was added or removed
        if (data.action === 'added') {
          // User was added to a room
          setToast({
            message: `You were added to ${data.room_name} by ${data.added_by}`,
            type: 'added'
          })
          // Refresh room list
          if (roomListRef.current) {
            roomListRef.current.refreshRooms()
          }
        } else if (data.action === 'removed') {
          // User was removed from a room
          setToast({
            message: `You were removed from ${data.room_name} by ${data.removed_by}`,
            type: 'removed'
          })
          // If currently in that room, switch to general
          if (currentRoom === data.room_name) {
            handleRoomChange(null)
          }

          // Refresh room list
          if (roomListRef.current) {
            roomListRef.current.refreshRooms()
          }
        }
      } else {
        // Someone else was added/removed, just refresh room list
        if (roomListRef.current) {
          roomListRef.current.refreshRooms()
        }
      }
    }

    socket.on('room_membership_changed', handleRoomMembershipChanged)

    return () => {
      socket.off('room_membership_changed', handleRoomMembershipChanged)
    }
  }, [socket, username, currentRoom])

  // COMBINED: Load user info AND all users on mount - ONLY ONCE
  useEffect(() => {
    const initializeUserData = async () => {
      try {
        // Load current user info
        console.log('📥 Loading current user info...')
        const userResponse = await getCurrentUser()
        setUserInfo({
          username: userResponse.data.username,
          userId: userResponse.data.id,
          avatarUrl: userResponse.data.avatar_url
        })
        console.log('✅ User info loaded')

        // Load all users
        await loadAllUsers()
      } catch (err) {
        console.error('Failed to initialize user data:', err)
      }
    }

    initializeUserData()
  }, [loadAllUsers]) // Only run once on mount

  // Socket connection - separate useEffect
  useEffect(() => {
    console.log('🔌 Setting up socket connection...')

    const isDevelopment = window.location.hostname === 'localhost'
    const socketUrl = isDevelopment
      ? 'http://localhost:8000'
      : window.location.hostname

    const newSocket = io(socketUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    })

    newSocket.on('connect', () => {
      console.log('✅ Connected to server')
      newSocket.emit('join_room', { username, user_id: userId })
    })

    newSocket.on('new_message', data => {
      console.log('📨 New message event received')
      if (roomListRef.current) {
        roomListRef.current.loadRooms()
      }
    })

    newSocket.on('users_updated', data => {
      console.log('👥 Users updated event')
      setAllUsers(data.users)
    })

    newSocket.on('avatar_updated', data => {
      console.log('📸 Avatar updated:', data.username)

      setAllUsers(prev =>
        prev.map(user =>
          user.id === data.user_id
            ? { ...user, avatar_url: data.avatar_url }
            : user
        )
      )

      if (data.user_id === userId) {
        setUserInfo(prev => ({
          ...prev,
          avatarUrl: data.avatar_url
        }))
      }
    })

    newSocket.on('user_typing', data => {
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

    newSocket.on('connect_error', error => {
      console.error('❌ Socket connection error:', error)
    })

    newSocket.on('disconnect', reason => {
      console.log('🔌 Disconnected:', reason)
    })

    setSocket(newSocket)

    return () => {
      console.log('🧹 Cleaning up socket connection')
      newSocket.off('connect')
      newSocket.off('new_message')
      newSocket.off('users_updated')
      newSocket.off('avatar_updated')
      newSocket.off('user_typing')
      newSocket.off('connect_error')
      newSocket.off('disconnect')
      newSocket.close()
    }
  }, [username, userId, token])

  useEffect(() => {
    if (socket) {
      loadActivityStats()
    }
  }, [socket])

  // Handle new messages with current room context
  useEffect(() => {
    if (!socket || !currentRoom) return

    const handleNewMessage = data => {
      if (data.room === currentRoom) {
        setMessages(prev => {
          // Check if this is an optimistic update being confirmed
          if (data.client_message_id) {
            // Replace temporary message with real one from server
            const hasTemp = prev.some(
              msg => msg.client_message_id === data.client_message_id
            )
            if (hasTemp) {
              return prev.map(msg =>
                msg.client_message_id === data.client_message_id
                  ? { ...data, status: 'sent' } // Update with real ID and status
                  : msg
              )
            }
          }

          // Check if we already have this message (avoid duplicates)
          if (prev.some(msg => msg.id === data.id)) {
            return prev
          }

          // Add new message with delivered status (if not from us)
          return [
            ...prev,
            {
              ...data,
              status: data.sender_id === userId ? 'sent' : 'delivered'
            }
          ]
        })

        // Mark as read if we're viewing this room and it's focused
        if (data.sender_id !== userId && document.hasFocus()) {
          setTimeout(() => {
            markMessagesAsRead([data.id])
          }, 1000) // Mark as read after 1 second
        } else {
          // Just mark room as read (updates unread count)
          markRoomAsRead(currentRoom).catch(err =>
            console.error('Failed to mark as read:', err)
          )
        }

        const isMentioned = data.mentioned_user_ids?.includes(userId)

        if (data.sender_id !== userId && !document.hasFocus()) {
          if (isMentioned || !currentRoomMuted) {
            playNotificationSound()
          }
        }

        // Scroll to bottom if near bottom
        setTimeout(() => {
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
        }, 100)
      } else {
        // Message in a different room
        if (data.sender_id !== userId) {
          const isMentioned = data.mentioned_user_ids?.includes(userId)

          // Get the mute status of the room where the message was sent
          let isRoomMuted = false
          if (roomListRef.current) {
            const rooms = roomListRef.current.getRooms()
            const messageRoom = rooms.find(r => r.name === data.room)
            isRoomMuted = messageRoom?.notifications_muted || false
          }

          // Play sound if mentioned (regardless of mute) OR if room not muted
          if (isMentioned || !isRoomMuted) {
            playNotificationSound()
          }
        }
      }

      // Clear typing indicator for the sender
      setTypingUsers(prev => {
        const roomTyping = prev[data.room] || []
        return {
          ...prev,
          [data.room]: roomTyping.filter(u => u !== data.username)
        }
      })

      // Refresh room list for preview update
      if (roomListRef.current) {
        roomListRef.current.loadRooms()
      }
    }

    socket.off('new_message')
    socket.on('new_message', handleNewMessage)

    return () => {
      socket.off('new_message', handleNewMessage)
    }
  }, [socket, currentRoom, userId, playNotificationSound, currentRoomMuted])

  // Listen for read receipts
  useEffect(() => {
    if (!socket) return

    const handleMessageRead = data => {
      // Update message status
      setMessages(prev =>
        prev.map(msg => {
          if (msg.id === data.message_id && msg.sender_id === userId) {
            return { ...msg, status: 'read' }
          }
          return msg
        })
      )
    }

    socket.off('message_read', handleMessageRead)
    socket.on('message_read', handleMessageRead)

    return () => {
      socket.off('message_read', handleMessageRead)
    }
  }, [socket, userId])

  // Listen for delivery receipts
  useEffect(() => {
    if (!socket) return

    const handleMessageDelivered = data => {
      console.log('Message delivered:', data)

      // Update message status to 'delivered'
      setMessages(prev =>
        prev.map(msg => {
          if (msg.id === data.message_id && msg.sender_id === userId) {
            return { ...msg, status: 'delivered' }
          }
          return msg
        })
      )
    }

    socket.off('message_delivered', handleMessageDelivered)
    socket.on('message_delivered', handleMessageDelivered)

    return () => {
      socket.off('message_delivered', handleMessageDelivered)
    }
  }, [socket, userId])

  // Listen for read receipts (existing - keep this too)
  useEffect(() => {
    if (!socket) return

    const handleMessageRead = data => {
      // Update message status to 'read'
      setMessages(prev =>
        prev.map(msg => {
          if (msg.id === data.message_id && msg.sender_id === userId) {
            return { ...msg, status: 'read' }
          }
          return msg
        })
      )
    }

    socket.off('message_read', handleMessageRead)
    socket.on('message_read', handleMessageRead)

    return () => {
      socket.off('message_read', handleMessageRead)
    }
  }, [socket, userId])

  // Mark messages as read when viewing room
  useEffect(() => {
    if (!currentRoom || !messages.length) return

    const unreadMessages = messages
      .filter(msg => msg.sender_id !== userId && msg.status !== 'read')
      .map(msg => msg.id)
      .filter(id => !id.toString().startsWith('temp-'))

    if (unreadMessages.length > 0 && document.hasFocus()) {
      const timer = setTimeout(() => {
        markMessagesAsRead(unreadMessages)
      }, 1000)

      return () => clearTimeout(timer)
    }
  }, [messages, currentRoom, userId])

  const handleAvatarUpload = async file => {
    try {
      const response = await uploadAvatar(file)
      // Socket.IO will broadcast the update, so just update local state
      setUserInfo(prev => ({
        ...prev,
        avatarUrl: response.data.avatar_url
      }))
      console.log('✅ Avatar uploaded')
    } catch (err) {
      console.error('Failed to upload avatar:', err)
      throw err
    }
  }

  // Load messages when room changes
  useEffect(() => {
    if (!currentRoom) return
    isInitialLoadRef.current = true
    setMessages([])
    setHasMoreMessages(true)
    loadMessages(currentRoom, null, true)
  }, [currentRoom])

  // Auto-scroll to bottom for new messages
  useEffect(() => {
    if (isInitialLoadRef.current && messages.length > 0) {
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'instant' })
        isInitialLoadRef.current = false
        const inputArea = document.querySelector('.input-area textarea')
        inputArea?.focus()
      }, 0)
    } else if (messages.length > 0) {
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
      if (container.scrollTop < 50 && !loadingMore && hasMoreMessages) {
        const oldestMessageId = messages.length > 0 ? messages[0].id : null
        if (oldestMessageId) {
          loadMoreMessages(oldestMessageId)
        }
      }
    }

    container.addEventListener('scroll', handleScroll)
    return () => container.removeEventListener('scroll', handleScroll)
  }, [messages, loadingMore, hasMoreMessages, currentRoom])

  const currentRoomTyping = (typingUsers[currentRoom] || []).filter(
    u => u !== username
  )

  // Auto-scroll when typing indicator appears
  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container) return

    const isNearBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight >
      150

    if (isNearBottom && currentRoomTyping.length > 0) {
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 100)
    }
  }, [currentRoomTyping.length])

  useEffect(() => {
    const loadRoomSettings = async () => {
      if (roomListRef.current) {
        const rooms = roomListRef.current.getRooms()
        const room = rooms.find(r => r.name === currentRoom)
        if (room) {
          setCurrentRoomMuted(room.notifications_muted || false)
        }
      }
    }
    loadRoomSettings()
  }, [currentRoom])

  useEffect(() => {
    const container = onlineUsersRef.current
    if (!container) return

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = container
      const parent = container.parentElement

      // Show top fade if scrolled down
      if (scrollTop > 10) {
        parent.classList.add('show-top-fade')
      } else {
        parent.classList.remove('show-top-fade')
      }

      // Show bottom fade if not at bottom
      if (scrollTop + clientHeight < scrollHeight - 10) {
        parent.classList.add('show-bottom-fade')
      } else {
        parent.classList.remove('show-bottom-fade')
      }
    }

    // Initial check
    handleScroll()

    container.addEventListener('scroll', handleScroll)
    // Re-check when users list changes
    handleScroll()

    return () => container.removeEventListener('scroll', handleScroll)
  }, [allUsers])

  useEffect(() => {
    if (!socket) return

    const handleMessageEdited = data => {
      console.log('Message edited:', data)

      // Update message in state if it's in current room
      if (data.room === currentRoom) {
        setMessages(prev =>
          prev.map(msg => {
            // Update the main message if it's the edited one
            if (msg.id === data.message_id) {
              return {
                ...msg,
                content: data.new_content,
                message: data.new_content,
                is_edited: true,
                edited_at: data.edited_at
              }
            }

            // Update reply_to data if this message replies to the edited message
            if (msg.reply_to && msg.reply_to.id === data.message_id) {
              return {
                ...msg,
                reply_to: {
                  ...msg.reply_to,
                  content: data.new_content
                }
              }
            }

            return msg
          })
        )
      }
      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    }

    socket.on('message_edited', handleMessageEdited)

    return () => {
      socket.off('message_edited', handleMessageEdited)
    }
  }, [socket, currentRoom])

  useEffect(() => {
    if (!socket) return

    const handleMessageDeleted = data => {
      console.log('Message deleted:', data)

      // Update message in state if it's in current room
      if (data.room === currentRoom) {
        setMessages(prev =>
          prev.map(msg =>
            msg.id === data.message_id
              ? {
                  ...msg,
                  content: '[This message was deleted]',
                  message: '[This message was deleted]',
                  message_type: 'deleted',
                  voice_memo_url: null,
                  voice_memo_duration: null,
                  media_url: null,
                  media_thumbnail_url: null,
                  media_width: null,
                  media_height: null,
                  media_size: null,
                  media_filename: null
                }
              : msg
          )
        )
      }
      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    }

    socket.on('message_deleted', handleMessageDeleted)

    return () => {
      socket.off('message_deleted', handleMessageDeleted)
    }
  }, [socket, currentRoom])

  const scrollToMessage = async messageId => {
    let element = document.getElementById(`message-${messageId}`)

    while (!element && hasMoreMessages) {
      document
        .getElementById(`message-${messages[0].id}`)
        .scrollIntoView({ behavior: 'smooth', block: 'center' })
      await new Promise(resolve => setTimeout(resolve, 250))
      element = document.getElementById(`message-${messageId}`)
    }

    if (!element) {
      alert('Message not found after loading all messages')
      return
    }

    if (!element.classList.contains('message-highlight')) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      element.classList.add('message-highlight')
      setTimeout(() => {
        element.classList.remove('message-highlight')
      }, 2000)
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  const handleToggleMute = async () => {
    try {
      const response = await toggleRoomMute(currentRoom)
      setCurrentRoomMuted(response.data.muted)

      // Refresh room list
      if (roomListRef.current) {
        await roomListRef.current.loadRooms()
      }
    } catch (err) {
      console.error('Failed to toggle mute:', err)
      alert('Failed to toggle notifications')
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

      const response = await getMessages(
        room,
        MESSAGES_CHUNK_SIZE,
        beforeMessageId
      )

      if (isInitial) {
        setMessages(response.data.messages)
      } else {
        setMessages(prev => [...response.data.messages, ...prev])
      }

      setLastReadMessageId(response.data.last_read_message_id)
      setHasMoreMessages(response.data.messages.length === MESSAGES_CHUNK_SIZE)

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

  const loadMoreMessages = useCallback(
    async beforeMessageId => {
      if (loadingMore) return

      setLoadingMore(true)
      const container = messagesContainerRef.current

      previousScrollHeightRef.current = container.scrollHeight

      try {
        const response = await getMessages(
          currentRoom,
          MESSAGES_CHUNK_SIZE,
          beforeMessageId
        )

        if (response.data.messages.length > 0) {
          setMessages(prev => [...response.data.messages, ...prev])
          setHasMoreMessages(
            response.data.messages.length === MESSAGES_CHUNK_SIZE
          )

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
      const response = await uploadVoiceMemo(currentRoom, audioBlob)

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
    if (clickedUserId === userId) return

    try {
      const response = await createDM(clickedUserId)

      if (roomListRef.current) {
        await roomListRef.current.loadRooms()
      }

      handleRoomChange(response.data)
    } catch (err) {
      console.error('Failed to create DM:', err)
      alert('Failed to create direct message')
    }
  }

  const handleRoomChange = async room => {
    setCurrentRoomData(room)
    console.log(room)
    setCurrentRoom(room.name)
    // setCurrentRoomDisplay(displayName)
    // setCurrentRoomMemberCount(member_count)
    // setCurrentRoomType(room_type)
  }

  const handleTyping = () => {
    if (!socket) return

    if (!isTypingRef.current) {
      socket.emit('typing', {
        room: currentRoom,
        username: username,
        user_id: userId,
        is_typing: true
      })
      isTypingRef.current = true
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }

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

  const handleSendMedia = async file => {
    try {
      const response = await uploadMedia(currentRoom, file)

      if (socket) {
        socket.emit('send_message', {
          message: `${
            response.data.media_type === 'image' ? 'Image' : 'Video'
          }`,
          user_id: userId,
          room: currentRoom,
          message_type: response.data.media_type,
          media_url: response.data.media_url,
          media_thumbnail_url: response.data.thumbnail_url,
          media_width: response.data.width,
          media_height: response.data.height,
          media_size: response.data.size,
          media_filename: response.data.filename
        })
      }
    } catch (err) {
      console.error('Failed to send media:', err)
      throw err
    }
  }

  const sendMessage = async () => {
    if (!inputMessage.trim() || !socket) return

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }
    socket.emit('typing', {
      room: currentRoom,
      username: username,
      user_id: userId,
      is_typing: false
    })

    if (editingMessage) {
      try {
        await editMessage(editingMessage.id, inputMessage)
        // The socket will broadcast the edit
        setEditingMessage(null)
        setInputMessage('')
      } catch (err) {
        console.error('Failed to edit message:', err)
        alert(err.response?.data?.detail || 'Failed to edit message')
      }
      return
    }

    // Optimistic update - add message immediately with "sending" status
    const clientMessageId = uuidv4()
    const optimisticMessage = {
      id: `temp-${clientMessageId}`,
      client_message_id: clientMessageId,
      content: inputMessage,
      message: inputMessage,
      sender_id: userId,
      sender_username: username,
      sender_avatar_url: userInfo.avatarUrl,
      timestamp: new Date().toISOString(),
      room: currentRoom,
      message_type: 'text',
      status: 'sending', // Optimistic status
      mentioned_user_ids: [],
      reply_to_message_id: replyingTo?.id || null,
      reply_to: replyingTo,
      is_edited: false,
      edited_at: null
    }
    setMessages(prev => [...prev, optimisticMessage])
    setInputMessage('')
    setReplyingTo(null)

    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, 0)

    const { text, mentionedUserIds } = parseMentions(inputMessage, allUsers)

    socket.emit('send_message', {
      message: inputMessage,
      user_id: userId,
      room: currentRoom,
      mentioned_user_ids: mentionedUserIds,
      reply_to_message_id: replyingTo?.id || null,
      client_message_id: clientMessageId
    })
    setInputMessage('')
    setReplyingTo(null)
  }

  const handleEditMessage = message => {
    setEditingMessage(message)
    setInputMessage(message.content)
    setTimeout(() => {
      document.querySelector('.input-area textarea')?.focus()
    }, 0)
  }

  const handleDeleteMessage = async message => {
    const confirmDelete = window.confirm(
      'Are you sure you want to delete this message? This cannot be undone.'
    )

    if (!confirmDelete) return

    try {
      await deleteMessage(message.id)
    } catch (err) {
      console.error('Failed to delete message:', err)
      alert(err.response?.data?.detail || 'Failed to delete message')
    }
  }

  const handleReplyToMessage = message => {
    setReplyingTo(message)
    setTimeout(() => {
      document.querySelector('.input-area textarea')?.focus()
    }, 0)
  }

  const cancelEdit = () => {
    setEditingMessage(null)
    setInputMessage('')
  }

  // Cancel reply
  const cancelReply = () => {
    setReplyingTo(null)
  }

  const handleGifSelect = gifUrl => {
    if (socket) {
      socket.emit('send_message', {
        message: '[GIF]',
        user_id: userId,
        room: currentRoom,
        message_type: 'gif', // Change to 'gif' instead of 'image'
        media_url: gifUrl,
        media_thumbnail_url: gifUrl,
        media_width: null,
        media_height: null,
        media_size: null,
        media_filename: 'giphy.gif'
      })
    }
  }

  const handleEmojiSelect = emoji => {
    if (mentionInputRef.current) {
      mentionInputRef.current.insertText(emoji)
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

  const handleCallUser = targetUsername => {
    if (voiceCallRef.current) {
      voiceCallRef.current.startCall(targetUsername)
    }
  }

  const shouldShowNewMessagesDivider = currentIndex => {
    if (!lastReadMessageId) return false

    const currentMsg = messages[currentIndex]
    const previousMsg = currentIndex > 0 ? messages[currentIndex - 1] : null

    return (
      currentMsg.id > lastReadMessageId &&
      currentMsg.sender_id !== userId &&
      (!previousMsg || previousMsg.id <= lastReadMessageId)
    )
  }

  const onlineCount = allUsers.filter(user => user.is_online).length

  if (currentRoom && loading && messages.length === 0) {
    return (
      <div className='chat-container'>
        <div className='loading'>Loading messages...</div>
      </div>
    )
  }

  const isSystemMessage = message => {
    return message.message_type.startsWith('system.')
  }

  const isFirstInGroup = (messages, i) => {
    if (i === 0) return true
    return (
      messages[i - 1].sender_id !== messages[i].sender_id ||
      isSystemMessage(messages[i - 1])
    )
  }

  const isLastInGroup = (messages, i) => {
    if (i === messages.length - 1) return true
    return (
      messages[i + 1].sender_id !== messages[i].sender_id ||
      isSystemMessage(messages[i + 1])
    )
  }

  const getMessagePosition = (messages, i) => {
    const first = isFirstInGroup(messages, i)
    const last = isLastInGroup(messages, i)
    return first && last ? 'single' : first ? 'first' : last ? 'last' : ''
  }

  const getSystemMesssageSubType = message => {
    return message.message_type.split('.')[1]
  }

  const toggleShowRoomActions = () => {
    setShowRoomActions(!showRoomActions)
  }

  const toggleShowInputActions = e => {
    e.stopPropagation()
    setShowInputActions(!showInputActions)
  }

  // const currentRoomData = rooms.find(r => r.name === currentRoom)

  return (
    <div
      className='chat-container'
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      {/* Mobile overlay - closes sidebar when clicked */}
      {sidebarOpen && (
        <div
          className='sidebar-overlay'
          onClick={() => setSidebarOpen(false)}
        />
      )}
      {/* Sidebar */}
      <div className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        {/* Mobile close button */}
        <button
          className='sidebar-close-btn mobile-only'
          onClick={() => setSidebarOpen(false)}
        >
          <X size={24} />
        </button>
        <h3 className='logo' onClick={() => window.location.reload()}>
          Chat App
        </h3>
        <div className='user-info'>
          <div className='user-info-header'>
            <AvatarUpload
              currentAvatarUrl={userInfo.avatarUrl}
              username={username}
              onUpload={handleAvatarUpload}
            />
            <div className='user-details'></div>
            <p>
              <strong>{username}</strong>
            </p>
            <button onClick={onLogout} className='logout-button-inline'>
              <LogOut size={16} style={{ verticalAlign: 'middle' }} />
            </button>
          </div>
        </div>
        <div className='online-users-container'>
          <h4>
            <Users
              size={18}
              style={{
                marginRight: '0.5rem',
                marginLeft: '0.5rem',
                verticalAlign: 'middle'
              }}
            />
            {onlineCount - 1}/{allUsers.length - 1} online
          </h4>
          <div className='online-users' ref={onlineUsersRef}>
            {allUsers
              .sort((a, b) => {
                if (a.is_online === b.is_online) {
                  return a.username.localeCompare(b.username)
                }
                return a.is_online ? -1 : 1
              })
              .map(user =>
                user.username === username ? null : (
                  <div
                    key={`${user.id}-${user.avatar_url || 'default'}`}
                    className={`user-item ${
                      user.id !== userId ? 'clickable' : ''
                    }`}
                    onClick={() => handleUserClick(user.id)}
                    title={user.id !== userId ? `Message ${user.username}` : ''}
                  >
                    <Avatar
                      avatarUrl={user.avatar_url}
                      username={user.username}
                      size='small'
                    />
                    <span
                      className={`status-dot ${
                        user.is_online ? 'online' : 'offline'
                      }`}
                      title={user.is_online ? 'Online' : 'Offline'}
                    ></span>
                    <span className={user.is_online ? '' : 'offline-username'}>
                      {user.username}
                    </span>
                    {user.is_online && (
                      <div
                        className='user-call-icon'
                        onClick={e => {
                          e.stopPropagation()
                          handleCallUser(user.username)
                        }}
                        title={`Call ${user.username}`}
                      >
                        <PhoneOutgoing size={16} />
                      </div>
                    )}
                  </div>
                )
              )}
          </div>
        </div>
        <RoomList
          ref={roomListRef}
          currentRoom={currentRoom}
          onRoomChange={handleRoomChangeMobile}
          username={username}
          onRoomsLoaded={setRooms}
        />
        {socket && (
          <VoiceCall
            socket={socket}
            username={username}
            userId={userId}
            ref={voiceCallRef}
          />
        )}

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
        <div className='sidebar-footer'>
          <Roadmap />
        </div>
      </div>

      <div className='chat-main'>
        {!currentRoom ? (
          <WelcomePage
            username={username}
            stats={activityStats}
            onRoomSelect={handleRoomChangeMobile}
            rooms={rooms}
          />
        ) : (
          <>
            {/* Drag overlay */}
            {dragActive && (
              <div className='drag-overlay'>
                <div className='drag-overlay-content'>
                  <Upload size={48} />
                  <p>Drop images or videos here</p>
                </div>
              </div>
            )}
            <div className='chat-header'>
              {/* Mobile menu button */}
              <button
                className='mobile-menu-btn mobile-only'
                onClick={() => setSidebarOpen(true)}
              >
                <Menu size={24} />
              </button>
              <div className='chat-header-container'>
                <div className='chat-header-buttons'>
                  <div className='room-settings-container'>
                    <div className='room-name'>
                      {currentRoom === 'general' ? (
                        <Hash size={18} />
                      ) : (
                        <UserIcon size={18} />
                      )}
                      <span>{currentRoomData.display_name}</span>
                    </div>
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
                </div>
                <div className='chat-header-actions-container'>
                  {showRoomActions && (
                    <div className='chat-header-actions'>
                      {currentRoom !== 'general' && socket && (
                        <GroupVideoCall
                          socket={socket}
                          username={username}
                          userId={userId}
                          roomName={currentRoom}
                        />
                      )}
                      <button
                        onClick={handleToggleMute}
                        className={`mute-toggle-btn ${
                          currentRoomMuted ? 'muted' : ''
                        }`}
                        title={
                          currentRoomMuted
                            ? 'Unmute notifications'
                            : 'Mute notifications'
                        }
                      >
                        {currentRoomMuted ? (
                          <BellOff
                            size={18}
                            style={{ verticalAlign: 'middle' }}
                          />
                        ) : (
                          <Bell size={18} style={{ verticalAlign: 'middle' }} />
                        )}
                      </button>
                      {currentRoom !== 'general' && (
                        <button
                          className='room-settings-btn'
                          onClick={() => setShowRoomSettings(true)}
                          title='Room settings'
                        >
                          <Settings
                            size={18}
                            style={{ verticalAlign: 'middle' }}
                          />
                        </button>
                      )}
                      {/* <span className='message-count-container'>
                      <div className='message-count'>
                        {messages.length} message
                        {messages.length !== 1 ? 's' : ''}
                      </div>
                      {!hasMoreMessages && messages.length > 0 && (
                        <div className='message-count'>(all loaded)</div>
                      )}
                    </span> */}
                    </div>
                  )}
                  <button
                    className={`chat-header-expand-actions-btn ${
                      showRoomActions ? 'expanded' : ''
                    }`}
                    onClick={toggleShowRoomActions}
                  >
                    <Plus size={18} />
                  </button>
                </div>
              </div>
            </div>

            <div
              className={`messages ${dragActive ? 'drag-active' : ''}`}
              ref={messagesContainerRef}
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
            >
              {dragActive && (
                <div className='drag-overlay'>
                  <div className='drag-overlay-content'>
                    <Upload size={48} />
                    <p>Drop images or videos here</p>
                  </div>
                </div>
              )}

              {loadingMore && (
                <div className='loading-more'>
                  <span className='loading-spinner'>
                    <LoaderCircle
                      size={26}
                      style={{ verticalAlign: 'middle' }}
                    />
                  </span>
                  Loading older messages...
                </div>
              )}

              {!hasMoreMessages && messages.length > 0 && (
                <div className='no-more-messages'>
                  <MessageCircle
                    size={20}
                    style={{ verticalAlign: 'middle', paddingRight: '0.5rem' }}
                  />
                  Beginning of conversation
                </div>
              )}

              {messages.length === 0 ? (
                <div className='no-messages'>
                  <MessageCircleOff
                    size={20}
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

                    {currentRoomData.member_count > 2 &&
                    !isSystemMessage(msg) &&
                    isFirstInGroup(messages, i) ? (
                      <div
                        className={`message-header ${
                          msg.sender_id === userId ? 'own-message' : ''
                        }`}
                      >
                        <span className='message-username'>
                          {msg.sender_username}
                        </span>
                      </div>
                    ) : null}

                    <div
                      className={[
                        'message-container',
                        msg.sender_id === userId ? 'own-message' : '',
                        isSystemMessage(msg) &&
                          msg.message_type.split('.').join(' ')
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {msg.sender_id !== userId && !isSystemMessage(msg) ? (
                        <div className='message-avatar'>
                          {isLastInGroup(messages, i) ? (
                            <Avatar
                              avatarUrl={msg.sender_avatar_url}
                              username={msg.sender_username}
                              size='small'
                            />
                          ) : null}
                        </div>
                      ) : null}

                      <div
                        className={[
                          'message',
                          msg.sender_id === userId && 'own-message',
                          getMessagePosition(messages, i),
                          msg.message_type === 'deleted' && 'deleted-message'
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        id={`message-${msg.id}`}
                      >
                        <div className='message-content'>
                          {msg.reply_to && msg.message_type !== 'deleted' && (
                            <div
                              className='message-reply-to'
                              onClick={() => scrollToMessage(msg.reply_to.id)}
                            >
                              <div className='message-reply-to-header'>
                                Replying to {msg.reply_to.sender_username}
                              </div>
                              <div className='message-reply-to-content'>
                                {msg.reply_to.message_type === 'voice_memo' ? (
                                  <VoiceMemoPlayer
                                    voiceMemoUrl={msg.reply_to.voice_memo_url}
                                    duration={msg.reply_to.voice_memo_duration}
                                    isOwnMessage={
                                      msg.reply_to.sender_id === userId
                                    }
                                    isReply={true}
                                  />
                                ) : ['image', 'video', 'gif'].includes(
                                    msg.reply_to.message_type
                                  ) ? (
                                  <MediaDisplay
                                    mediaUrl={msg.reply_to.media_url}
                                    mediaType={msg.reply_to.message_type}
                                    thumbnailUrl={
                                      msg.reply_to.media_thumbnail_url
                                    }
                                    width={msg.reply_to.media_width}
                                    height={msg.reply_to.media_height}
                                    filename={msg.reply_to.media_filename}
                                    isReply={true}
                                  />
                                ) : msg.reply_to.message_type === 'video' ? (
                                  '🎥 Video'
                                ) : (
                                  msg.reply_to.content
                                )}
                              </div>
                            </div>
                          )}
                          {msg.message_type === 'deleted' ? (
                            <div className='deleted-message-content'>
                              <em>This message was deleted</em>
                            </div>
                          ) : isSystemMessage(msg) ? (
                            <div
                              className={`system-message-content ${getSystemMesssageSubType(
                                msg
                              )}`}
                            >
                              {getSystemMesssageSubType(msg) ===
                              'member_removed' ? (
                                <UserMinus2 size={20} />
                              ) : getSystemMesssageSubType(msg) ===
                                'member_added' ? (
                                <UserPlus2 size={20} />
                              ) : getSystemMesssageSubType(msg) ===
                                'avatar_changed' ? (
                                <ImagePlus size={20} />
                              ) : getSystemMesssageSubType(msg) ===
                                'name_changed' ? (
                                <Pencil size={20} />
                              ) : null}
                              <em>{msg.message || msg.content}</em>
                            </div>
                          ) : msg.message_type === 'voice_memo' ? (
                            <VoiceMemoPlayer
                              voiceMemoUrl={msg.voice_memo_url}
                              duration={msg.voice_memo_duration}
                              isOwnMessage={msg.sender_id === userId}
                            />
                          ) : ['image', 'video', 'gif'].includes(
                              msg.message_type
                            ) ? (
                            <MediaDisplay
                              mediaUrl={msg.media_url}
                              mediaType={msg.message_type}
                              thumbnailUrl={msg.media_thumbnail_url}
                              width={msg.media_width}
                              height={msg.media_height}
                              filename={msg.media_filename}
                            />
                          ) : (
                            <ProcessContent
                              content={msg.message || msg.content}
                              currentUser={username}
                              mentionedUsers={allUsers
                                .filter(user =>
                                  msg.mentioned_user_ids.includes(user.id)
                                )
                                .map(user => user.username)}
                            />
                          )}
                        </div>
                      </div>
                      <div className='message-info-container'>
                        {/* Show status for own messages */}
                        {msg.sender_id === userId && !isSystemMessage(msg) && (
                          <span className='message-status'>
                            {msg.status === 'sending' && <Send size={16} />}
                            {msg.status === 'sent' && <Check size={16} />}
                            {msg.status === 'delivered' && (
                              <CheckCheck size={16} />
                            )}
                            {msg.status === 'read' && (
                              <span className='read-checkmark'>
                                <CheckCheck size={16} />
                              </span>
                            )}
                          </span>
                        )}
                        {!isSystemMessage(msg) ? (
                          <>
                            <MessageActions
                              message={msg}
                              currentUserId={userId}
                              onEdit={handleEditMessage}
                              onReply={handleReplyToMessage}
                              onDelete={handleDeleteMessage}
                            />
                          </>
                        ) : null}
                        <span className='message-timestamp'>
                          {formatDate(new Date(msg.timestamp))}
                          {msg.is_edited && (
                            <span className='message-edited'>(edited)</span>
                          )}
                        </span>
                        <span className='message-id'>[{msg.id}]</span>
                      </div>
                    </div>
                  </React.Fragment>
                ))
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

              <div ref={messagesEndRef} />
            </div>

            {/* Input area with edit/reply preview */}
            <div className='input-area-container'>
              {/* Edit preview */}
              {editingMessage && (
                <div className='reply-preview'>
                  <div className='reply-preview-content'>
                    <div className='reply-preview-header'>
                      ✏️ Editing message
                    </div>
                    <div className='reply-preview-text'>
                      {editingMessage.content}
                    </div>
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
                      💬 Replying to {replyingTo.sender_username}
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

              <div className='input-area'>
                <button
                  className={`expand-input-actions-btn ${
                    showInputActions ? 'expanded' : ''
                  }`}
                  onClick={toggleShowInputActions}
                >
                  <Plus size={22} />
                </button>

                {/* {showInputActions && ( */}
                <div
                  className={`input-extra-actions-container ${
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
                    onSend={handleSendMedia}
                    disabled={!socket}
                  />
                  <VoiceMemoRecorder
                    onSend={handleSendVoiceMemo}
                    disabled={!socket}
                  />
                </div>
                {/* )} */}

                <MentionInput
                  ref={mentionInputRef}
                  value={inputMessage}
                  onChange={handleInputChange}
                  onKeyPress={handleKeyPress}
                  placeholder={`Message ${currentRoomData.display_name}...`}
                  users={allUsers}
                  currentUserId={userId}
                />
                <button
                  className='send-button'
                  onClick={sendMessage}
                  disabled={!inputMessage.trim()}
                >
                  <Send size={20} style={{ verticalAlign: 'middle' }} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      {showRoomSettings && (
        <RoomSettings
          roomData={currentRoomData}
          allUsers={allUsers}
          onClose={() => setShowRoomSettings(false)}
          onAvatarUpdate={(roomName, avatarUrl) => {
            setRooms(prev =>
              prev.map(r =>
                r.name === roomName ? { ...r, avatar_url: avatarUrl } : r
              )
            )
          }}
          onDisplayNameUpdate={(roomName, displayName) => {
            setRooms(prev =>
              prev.map(r =>
                r.name === roomName ? { ...r, display_name: displayName } : r
              )
            )
          }}
        />
      )}

      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  )
}

export default Chat
