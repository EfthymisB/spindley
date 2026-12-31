import ResizablePanel from './ResizablePanel'
import { verifyMembers } from '../services/fingerprints'
import React, {
  useState,
  useEffect,
  useRef,
  useLayoutEffect,
  useCallback,
  useMemo
} from 'react'
import io from 'socket.io-client'
import { Capacitor } from '@capacitor/core'
import { App as NativeApp } from '@capacitor/app'
import { LocalNotifications } from '@capacitor/local-notifications'
import { android, clearPreviews, enableAlerts, firebase, notifyMessage, preference, syncPreviews } from '../utils/notifications'
import { PushNotifications } from '@capacitor/push-notifications'
import api from '../services/api'
import { alertAudio } from '../utils/alertAudio'
import { countsAsUnread } from '../utils/unread'

import {
  Bell,
  BellOff,
  Github,
  ArrowLeft,
  Headset,
  Phone,
  Search,
  Settings,
  SquarePen,
  X,
  Plus,
  Ellipsis,
  PanelRightOpen,
  PanelRightClose,
  Video
} from 'lucide-react'

import {
  createDM,
  getActivityStats,
  getAllUsersStatus,
  getCurrentUser,
  getMediaTypes,
  getMessages,
  markMessagesAsRead,
  markRoomAsRead,
  toggleRoomMute,
  getRoomKeys,
  updateRoomKeys,
  createThread
} from '../services/api'

import './Chat.css'
import { uploadAvatar } from '../services/api'
import Avatar from './Avatar'
import ChatInput from './ChatInput'
import ChatMessages from './ChatMessages'
import cryptoService from '../services/crypto'
import E2EESetupModal from './E2EESetupModal'
import GroupVideoCall from './GroupVideoCall'
import CallTimer from './CallTimer'
import KeyBackup from './KeyBackup'
import KeyWarning from './KeyWarning'
import Roadmap from './Roadmap'
import FAQ from './FAQ'
import RoomList from './RoomList'
import RoomSettings from './RoomSettings'
import Toast from './Toast'
import Utils from './Utils'
import VoiceCall from './VoiceCall'
import AppUpdate from './AppUpdate'
import WelcomePage from './WelcomePage'
import PeopleList from './PeopleList'
import PersonCard from './PersonCard'
import SpindleMark from './SpindleMark'
import StatusDot from './StatusDot'
import UserTab from './UserTab'
import RoomSidebar from './RoomSidebar'
import ThreadView from './ThreadView'
import { REPOSITORY, getSocketUrl } from '../config'
import { NamesContext, callsAreSilent, messagesAreSilent, statusLabel } from '../utils/people'

const MESSAGES_CHUNK_SIZE = 50

const ROOM_FILTERS = {
  All: () => true,
  Unread: room => room.unread_count > 0,
  Direct: room => room.room_type === 'dm',
  Rooms: room => room.room_type !== 'dm'
}

// The server sends how long a call has been going, as device clocks differ
const withStart = call => call && { ...call, since: Date.now() - call.seconds * 1000 }

function Chat ({ username, userId, onLogout }) {
  console.debug('🔴 Chat component rendered')
  const [messages, setMessages] = useState([])
  const [allUsers, setAllUsers] = useState([])
  const [userInfo, setUserInfo] = useState({
    username,
    userId,
    avatarUrl: null
  })
  const [socket, setSocket] = useState(null)
  const paused = useRef(false)
  const inBackground = () => Capacitor.getPlatform() === 'android' && (paused.current || document.hidden)
  const [mediaTypes, setMediaTypes] = useState([])
  const [hasMoreMessages, setHasMoreMessages] = useState(true)
  const [currentRoom, setCurrentRoom] = useState(null)
  const [currentRoomData, setCurrentRoomData] = useState(null)
  const [rooms, setRooms] = useState([])
  const [activityStats, setActivityStats] = useState(null)
  const [lastReadMessageId, setLastReadMessageId] = useState(null)
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('messageSounds') !== 'off')
  const [alerts, setAlerts] = useState(() => android && localStorage.getItem(preference(userId)) === 'on')
  const [notificationRoom, setNotificationRoom] = useState(null)
  const [currentRoomMuted, setCurrentRoomMuted] = useState(false)
  const [showRoomSettings, setShowRoomSettings] = useState(false)
  const [showRoomActions, setShowRoomActions] = useState(false)
  const [callButtonSlot, setCallButtonSlot] = useState(null)
  const [directCallWith, setDirectCallWith] = useState(null)
  const groupCallRef = useRef(null)
  // Where the sound of calls plays
  const [outputId, setOutputId] = useState('')
  const callOutput = { id: outputId, set: setOutputId }
  const [toast, setToast] = useState(null)
  const [touchStart, setTouchStart] = useState(null)
  const [touchEnd, setTouchEnd] = useState(null)
  const [sidebarTab, setSidebarTab] = useState('rooms') // 'rooms', 'users' or 'you'. Fills the screen of a phone while no chat is open
  const [roomFilter, setRoomFilter] = useState('All')
  const [shownPerson, setShownPerson] = useState(null) // The id
  const [roomSearch, setRoomSearch] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [roomSidebarOpen, setRoomSidebarOpen] = useState(false)
  const [e2eeReady, setE2eeReady] = useState(false)
  const [showKeyBackup, setShowKeyBackup] = useState(false)
  const [showKeyWarning, setShowKeyWarning] = useState(false)
  const [showE2EESetup, setShowE2EESetup] = useState(false)
  const [e2eeSetupAttempt, setE2eeSetupAttempt] = useState(0)
  const [activeThread, setActiveThread] = useState(null)

  const historyRequest = useRef(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const historyAnchor = useRef(null)
  const scrollTimeoutRef = useRef(null)
  const lastMarkedMessagesRef = useRef(new Set())
  const markingInProgressRef = useRef(new Set())

  const messagesEndRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const roomListRef = useRef(null)
  const roomChanges = useRef(0) // Made here, so a list asked for before is out of date
  const voiceCallRef = useRef(null)
  const isInitialLoadRef = useRef(true)
  const notificationSoundRef = useRef(null)
  const chatInputRef = useRef(null)
  const isLoadingUsersRef = useRef(false)
  const previousMessageCountRef = useRef(null)

  const minSwipeDistance = 150
  const leftEdgeThreshold = 250

  const memoizedAllUsers = useMemo(() => {
    console.debug('🔄 Memoizing allUsers')
    return allUsers
  }, [allUsers])

  // const memoizedAllUsers = allUsers

  const names = useMemo(() => new Map(allUsers.map(user => [user.username, user.display_name])), [allUsers])
  const me = allUsers.find(user => user.id === userId) ??
    { id: userId, username, display_name: username, avatar_url: userInfo.avatarUrl, status: 'available', is_online: true }

  const onTouchStart = e => {
    setTouchEnd(null)
    // Not in the pictures and dialogs above the chat, whose touches arrive here too
    setTouchStart(e.currentTarget.contains(e.target) && !e.target.closest('dialog') ? e.targetTouches[0].clientX : null)
  }

  const onTouchMove = e => {
    setTouchEnd(e.targetTouches[0].clientX)
  }

  const onTouchEnd = () => {
    if (!touchStart || !touchEnd) return

    const distance = touchStart - touchEnd
    const isRightSwipe = distance < -minSwipeDistance
    const startedFromLeftEdge = touchStart <= leftEdgeThreshold

    if (isRightSwipe && startedFromLeftEdge && currentRoom && window.innerWidth <= 768) openList()
  }

  // Initialize E2EE on mount
  useEffect(() => {
    let cancelled = false
    const initE2EE = async () => {
      try {
        console.debug('🔐 Initializing E2EE...')

        // Initialize IndexedDB
        await cryptoService.initDB()

        // Try to load existing private key
        if (!(await cryptoService.loadPrivateKey(userId))) {
          throw new Error('Sign in again to recover your encryption key')
        }

        await cryptoService.loadAllGroupKeys()
        if (cancelled) return
        setE2eeReady(true)

      } catch (err) {
        console.error('❌ E2EE initialization failed:', err)
        setToast({
          message:
            err.response?.data?.detail ||
            'Failed to initialize encryption. Please refresh.',
          type: 'error'
        })
      }
    }

    if (userId) {
      initE2EE()
    }
    return () => { cancelled = true }
  }, [userId, username])

  // Load room encryption keys when room changes.
  // A direct chat gets its key with the first message, so that only looking at it has no effect
  const loadRoomKeys = useCallback(async (sending = false) => {
    if (!currentRoom || !e2eeReady) return

    console.debug('  🔑 Loading keys for room:', currentRoom)

    try {
      let response = await getRoomKeys(currentRoom)

      // If needs_setup but room already has members, retry a few times
      // (keys might be uploading from another client during rotation)
      if (
        response.data.needs_setup &&
        response.data.room_type !== 'dm' &&
        response.data.member_public_keys &&
        Object.keys(response.data.member_public_keys).length > 1
      ) {
        console.debug('  ⏳ Keys not ready yet, retrying...')
        setShowE2EESetup(true)

        const maxAttempts = 3
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          setE2eeSetupAttempt(attempt)
          await new Promise(resolve => setTimeout(resolve, 500))
          response = await getRoomKeys(currentRoom)
          if (response.data.encrypted_key) {
            break
          }
        }

        setShowE2EESetup(false)
        setE2eeSetupAttempt(0)
      }

      try {
        await verifyMembers(userId, response.data.member_public_keys)
      } catch (error) {
        cryptoService.roomVersions.delete(currentRoom)
        throw error
      }
      if (response.data.needs_setup && response.data.room_type === 'dm' && !sending) {
        cryptoService.roomVersions.delete(currentRoom)
        return
      }
      if (response.data.needs_setup) {
        console.debug('  🔑 Setting up room encryption...')

        // Generate shared AES key (for BOTH DMs and groups)
        const groupKey = await cryptoService.generateGroupKey()

        const memberPublicKeys = {}
        for (const [id, data] of Object.entries(
          response.data.member_public_keys
        )) {
          if (data.public_key) {
            memberPublicKeys[id] = data.public_key
            console.debug(`    ✓ Got public key for ${data.username}`)
          } else {
            console.warn(`    ✗ No public key for user ${id}`)
          }
        }

        console.debug(
          '    Encrypting shared key for',
          Object.keys(memberPublicKeys).length,
          'members'
        )

        const encryptedKeys = await cryptoService.encryptGroupKeyForMembers(
          groupKey,
          memberPublicKeys
        )

        console.debug('    Uploading encrypted keys to server...')
        await updateRoomKeys(currentRoom, encryptedKeys)
        response = await getRoomKeys(currentRoom)
      }
      const { encrypted_key, key_version } = response.data
      if (!encrypted_key || !key_version) throw new Error('Room key unavailable')
      if (cryptoService.roomVersions.get(currentRoom) === key_version) return
      const key = await cryptoService.decryptGroupKey(encrypted_key)
      if (cryptoService.accountId !== userId) return
      if (!cryptoService.groupKeyHistory[currentRoom]) {
        cryptoService.groupKeyHistory[currentRoom] =
          await cryptoService.loadGroupKeyHistory(currentRoom)
      }
      await cryptoService.rotateGroupKey(currentRoom, key)
      cryptoService.roomVersions.set(currentRoom, key_version)
    } catch (error) {
      console.error('  ❌ Failed to load room keys:', error)
      console.error('    Error details:', error.message)
      throw error
    }
  }, [currentRoom, e2eeReady, userId])

  // For sending. Makes the key when the room has none yet
  const roomKeyVersion = useCallback(async () => {
    if (!cryptoService.roomVersions.has(currentRoom)) await loadRoomKeys(true)
    return cryptoService.roomVersions.get(currentRoom)
  }, [currentRoom, loadRoomKeys])

  useEffect(() => {
    if (!socket) return
    const refresh = async ({ room_name }, sending = false) => {
      if (room_name !== currentRoom) return
      try {
        await loadRoomKeys(sending)
      } catch (error) {
        setToast({ type: 'error', message: 'Could not refresh room encryption keys.' })
      }
    }
    const onKeyMessage = data => {
      if (data.message_type === 'system.room_keys_rotated') {
        refresh({ room_name: data.room.name })
      }
    }
    const retry = data => {
      refresh(data, true)
      setToast({ type: 'error', message: 'Room keys changed. Please resend your message.' })
    }
    socket.on('room_key_rotation_needed', refresh)
    socket.on('refresh_room_key', retry)
    socket.on('new_message', onKeyMessage)
    return () => {
      socket.off('room_key_rotation_needed', refresh)
      socket.off('refresh_room_key', retry)
      socket.off('new_message', onKeyMessage)
    }
  }, [socket, currentRoom, loadRoomKeys])

  // Check if user needs to see warning
  // useEffect(() => {
  //   const checkBackupStatus = async () => {
  //     const hasBackedUp = localStorage.getItem(`keys_backed_up_${userId}`)
  //     const keyAge = localStorage.getItem(`key_created_${userId}`)

  //     if (
  //       !hasBackedUp &&
  //       (!keyAge || Date.now() - parseInt(keyAge) > 86400000)
  //     ) {
  //       // Show warning if no backup and keys older than 1 day
  //       setShowKeyWarning(true)
  //     }
  //   }

  //   if (e2eeReady) {
  //     checkBackupStatus()
  //   }
  // }, [e2eeReady, userId])

  // Clear cache when changing rooms
  useEffect(() => {}, [currentRoom])

  const handleBackupClick = () => {
    setShowKeyWarning(false)
    setShowKeyBackup(true)
  }

  const handleDismissWarning = () => {
    setShowKeyWarning(false)
    // Remind again in 7 days
    localStorage.setItem(`warning_dismissed_${userId}`, Date.now().toString())
  }

  // Initialize notification sound
  useEffect(() => {
    notificationSoundRef.current = alertAudio('message_received')
  }, [])

  // Play notification sound - wrapped in useCallback
  const playNotificationSound = useCallback(() => {
    if (soundEnabled && !messagesAreSilent(me.status) && notificationSoundRef.current) {
      notificationSoundRef.current.play().catch(err => {
        console.debug('Could not play notification sound:', err)
      })
    }
  }, [soundEnabled, me.status])

  const loadActivityStats = async () => {
    try {
      const response = await getActivityStats()
      setActivityStats(response.data)
    } catch (err) {
      console.error('Failed to load activity stats:', err)
      setToast({
        message: err.response?.data?.detail,
        type: 'error'
      })
    }
  }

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
      console.debug('Room avatar updated')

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
      console.debug('Room display name updated')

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

  // Add useEffect to listen for room membership changes
  useEffect(() => {
    if (!socket) return

    const handleRoomMembershipChanged = data => {
      console.debug('👥 Room membership changed')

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
        } else if (data.action === 'left') {
          // User left a room
          setToast({
            message: `${names.get(data.username) ?? data.username} left ${data.room_name}`,
            type: 'info'
          })
        }
      }

      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    }

    const handleRoomDeleted = data => {
      setToast({
        message: `${data.room_name} was deleted by ${data.deleted_by}`,
        type: 'warning'
      })

      // If currently in that room, clear it
      if (currentRoom === data.room_name) {
        setCurrentRoom(null)
        setCurrentRoomData(null)
        setMessages([])
      }

      // Refresh room list
      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    }

    socket.on('room_membership_changed', handleRoomMembershipChanged)
    socket.on('room_deleted', handleRoomDeleted)

    return () => {
      socket.off('room_membership_changed', handleRoomMembershipChanged)
      socket.off('room_deleted', handleRoomDeleted)
    }
  }, [socket, username, currentRoom])

  useEffect(() => {
    const initializeUserData = async () => {
      try {
        const mediaTypes = await getMediaTypes()
        setMediaTypes(mediaTypes.data.env)

        console.debug('📥 Loading current user info...')
        const userResponse = await getCurrentUser()
        setUserInfo(prev => ({
          ...prev,
          username: userResponse.data.username,
          userId: userResponse.data.id,
          avatarUrl: userResponse.data.avatar_url
        }))
        console.debug('✅ User info loaded')

        // Load all users inline
        if (isLoadingUsersRef.current) {
          console.debug('⏸️ Already loading users, skipping...')
          return
        }

        try {
          isLoadingUsersRef.current = true
          console.debug('📥 Loading all users...')
          const response = await getAllUsersStatus()
          setAllUsers(response.data)

          console.debug('✅ Users loaded:', response.data.length)
        } catch (err) {
          console.error('Failed to load users:', err)
          setToast({
            message: err.response?.data?.detail || 'Failed to load users.',
            type: 'error'
          })
        } finally {
          isLoadingUsersRef.current = false
        }
      } catch (err) {
        console.error('Failed to initialize user data:', err)
        setToast({
          message:
            err.response?.data?.detail || 'Failed to initialize user data.',
          type: 'error'
        })
      }
    }

    initializeUserData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // ✅ Empty deps - run only once

  // Socket connection - separate useEffect
  useEffect(() => {
    console.debug('🔌 Setting up socket connection...')

    const socketUrl = getSocketUrl()

    const newSocket = io(socketUrl, {
      auth: { userId },
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    })

    newSocket.on('connect', () => {
      console.debug('✅ Connected to server')
      newSocket.emit('user_connected', {})
    })

    // Sent on every connection, and when an administrator changes it
    newSocket.on('soft_ban', softBan => setUserInfo(prev => ({ ...prev, softBan })))

    newSocket.on('users_updated', data => {
      console.debug('👥 Users updated event')
      setAllUsers(prev => {
        // Only update if data actually changed
        if (JSON.stringify(prev) === JSON.stringify(data.users)) {
          console.debug('⏭️ Users unchanged, skipping update')
          return prev // Don't trigger re-render
        }
        return data.users
      })
      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    })

    newSocket.on('avatar_updated', data => {
      console.debug('📸 Avatar updated')

      setAllUsers(prev => {
        const hasChanged = prev.some(
          user =>
            user.id === data.user_id && user.avatar_url !== data.avatar_url
        )

        if (!hasChanged) {
          console.debug('⏭️ Avatar already updated, skipping')
          return prev
        }

        return prev.map(user =>
          user.id === data.user_id
            ? { ...user, avatar_url: data.avatar_url }
            : user
        )
      })

      if (data.user_id === userId) {
        setUserInfo(prev => {
          if (prev.avatarUrl === data.avatar_url) {
            return prev // Don't update if same
          }
          return {
            ...prev,
            avatarUrl: data.avatar_url
          }
        })
      }

      // If it's not the current user and the rooms is a DM,
      // update the avatar (DM's avatar is the other user's avatar)
      if (data.user_id !== userId) {
        setRooms(prev =>
          prev.map(room =>
            room.room_type === 'dm' &&
            room.members.some(member => member.id === data.user_id)
              ? { ...room, avatar_url: data.avatar_url }
              : room
          )
        )
      }
    })

    // newSocket.on('user_typing', data => {
    //   const { room, username: typingUsername, is_typing } = data

    //   setTypingUsers(prev => {
    //     const roomTyping = prev[room] || []

    //     if (is_typing) {
    //       if (!roomTyping.includes(typingUsername)) {
    //         return { ...prev, [room]: [...roomTyping, typingUsername] }
    //       }
    //     } else {
    //       return {
    //         ...prev,
    //         [room]: roomTyping.filter(u => u !== typingUsername)
    //       }
    //     }

    //     return prev
    //   })
    // })

    newSocket.on('connect_error', error => {
      console.error('❌ Socket connection error:', error)
    })

    newSocket.on('disconnect', reason => {
      if (reason === 'io server disconnect') onLogout()
      console.debug('🔌 Disconnected:', reason)
      cryptoService.clearMessageCache()
    })

    setSocket(newSocket)

    return () => {
      console.debug('🧹 Cleaning up socket connection')
      cryptoService.clearMessageCache()
      newSocket.off('connect')
      newSocket.off('soft_ban')
      newSocket.off('users_updated')
      newSocket.off('avatar_updated')
      // newSocket.off('user_typing')
      newSocket.off('connect_error')
      newSocket.off('disconnect')
      newSocket.close()
    }
  }, [username, userId])

  useEffect(() => {
    if (socket) {
      loadActivityStats()
    }
  }, [socket])

  // Handle new messages with current room context
  useEffect(() => {
    if (!socket) return

    const handleNewMessage = async data => {
      if (!data.room.member_user_ids.includes(userId)) {
        console.debug('⏭️ Ignoring message for room we are not a member of')
        return
      }

      console.debug('📨 New message')
      // No message sound for hanging up
      const silent = data.sender_id === userId || data.message_type === 'system.call_ended'
      if (inBackground() && alerts && !firebase) {
        notifyMessage(data, rooms.find(room => room.name === data.room.name), userId, me.status, soundEnabled)
          .catch(() => console.warn('Could not display message notification'))
      }
      if (data.room.name === currentRoom) {
        // Skip thread messages from main chat - they should only appear in ThreadView
        // But don't return early, we still need to handle other side effects
        if (!data.thread_id) {
          // Decrypt message before displaying.
          // Our own messages need it too: they may come from another device
          if (data.message_type !== 'system.room_keys_rotated' && !cryptoService.roomVersions.has(currentRoom)) {
            await loadRoomKeys().catch(() => {}) // The first message of a direct chat comes right after its key
          }
          const decryptedMessage = await cryptoService.decryptGroupMessage(data)

          setMessages(prev => {
            // Check if this is an optimistic update being confirmed
            if (data.client_message_id) {
              // Replace temporary message with real one from server
              const hasTemp = prev.some(
                msg => msg.client_message_id === data.client_message_id
              )
              if (hasTemp) {
                return prev.map(msg => {
                  if (msg.client_message_id !== data.client_message_id) {
                    return msg
                  }
                  return {
                    ...data,
                    content: msg.content,
                    reply_to: msg.reply_to,
                    status: 'sent'
                  }
                })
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
                ...decryptedMessage,
                status: data.sender_id === userId ? 'sent' : 'delivered'
              }
            ]
          })

          // Mark as read if we're viewing this room and it's focused
          const background = inBackground()
          if (!background && data.sender_id !== userId && document.hasFocus()) {
            setTimeout(() => {
              if (inBackground()) return
              markMessagesAsRead([data.id]).catch(err =>
                console.error('Failed to mark as read:', err)
              )
            }, 1000) // Mark as read after 1 second
          } else if (!background) {
            // Just mark room as read (updates unread count)
            markRoomAsRead(currentRoom).catch(err =>
              console.error('Failed to mark as read:', err)
            )
          }

          const isMentioned = data.mentioned_user_ids?.includes(userId)

          if (!silent && !document.hasFocus() && !inBackground()) {
            if (isMentioned || !currentRoomMuted) {
              playNotificationSound()
            }
          }
        } // End of !data.thread_id check
      } else {
        // Message in a different room
        if (!silent && !inBackground()) {
          const isMentioned = data.mentioned_user_ids?.includes(userId)

          // Get the mute status of the room where the message was sent
          const messageRoom = rooms.find(r => r.name === data.room.name)
          const isRoomMuted = messageRoom?.notifications_muted || false

          // Play sound if mentioned (regardless of mute) OR if room not muted
          if (isMentioned || !isRoomMuted) {
            playNotificationSound()
          }
        }
      }

      // Clear typing indicator for the sender
      // TODO!!
      // setTypingUsers(prev => {
      //   const roomTyping = prev[data.room.name] || []
      //   return {
      //     ...prev,
      //     [data.room.name]: roomTyping.filter(u => u !== data.username)
      //   }
      // })

      // Update room's last message in state (more efficient than full refresh)
      const unread = data.room.name !== currentRoom && countsAsUnread(data, userId)
      if (unread) roomChanges.current++
      if (!rooms.some(room => room.name === data.room.name)) roomListRef.current?.refreshRooms()
      setRooms(prev => {
        return prev.map(room => {
          if (room.name === data.room.name) {
            // A list loaded just before this event may already count the message
            const counted = room.last_message?.id >= data.id
            return {
              ...room,
              started: room.started || data.message_type !== 'system.room_keys_rotated',
              unread_count: (room.unread_count || 0) + (unread && !counted ? 1 : 0),
              last_message: {
                ...data,
                type: data.message_type,
                time: data.timestamp,
                preview: data.content
              }
            }
          }
          return room
        })
      })
    }

    socket.on('new_message', handleNewMessage)

    return () => {
      socket.off('new_message', handleNewMessage)
    }
  }, [socket, currentRoom, userId, playNotificationSound, currentRoomMuted, alerts, rooms, me.status, soundEnabled, loadRoomKeys])

  useEffect(() => {
    if (!socket) return

    const handleReactionAdded = data => {
      console.debug('➕ Reaction added')
      setMessages(prev => {
        return prev.map(msg => {
          if (msg.id === data.message_id) {
            const old_reactions = msg.reactions || {}
            const new_reactions = {
              ...old_reactions,
              [data.reaction_type]: old_reactions[data.reaction_type]
                ? [...old_reactions[data.reaction_type], data.user_id]
                : [data.user_id]
            }
            return {
              ...msg,
              reactions: new_reactions
            }
          }
          return msg
        })
      })
    }

    const handleReactionRemoved = data => {
      console.debug('➖ Reaction removed')
      setMessages(prev => {
        return prev.map(msg => {
          if (msg.id === data.message_id) {
            const old_reactions = msg.reactions || {}
            const updated_users = (
              old_reactions[data.reaction_type] || []
            ).filter(uid => uid !== data.user_id)

            // Create new reactions object without mutation
            const new_reactions = {}
            Object.keys(old_reactions).forEach(key => {
              if (key === data.reaction_type) {
                // Only include if there are users left
                if (updated_users.length > 0) {
                  new_reactions[key] = updated_users
                }
              } else {
                new_reactions[key] = old_reactions[key]
              }
            })

            return {
              ...msg,
              reactions: new_reactions
            }
          }
          return msg
        })
      })
    }

    const handleStarred = data => {
      setMessages(prev => prev.map(msg =>
        msg.id === data.message_id ? { ...msg, is_starred: data.starred } : msg
      ))
    }

    // const handlePollVoteUpdate = data => {
    //   console.debug('📊 Poll vote update received')
    //   setMessages(prev => {
    //     return prev.map(msg => {
    //       if (msg.id === data.pollId) {
    //         return {
    //           ...msg,
    //           poll_data: {
    //             ...msg.poll_data,
    //             votes: data.votes
    //           }
    //         }
    //       }
    //       return msg
    //     })
    //   })
    // }

    console.log('Setting up reaction and poll listeners')

    socket.on('reaction_added', handleReactionAdded)
    socket.on('reaction_removed', handleReactionRemoved)
    socket.on('message_starred', handleStarred)
    // socket.on('poll_vote_update', handlePollVoteUpdate)

    return () => {
      console.log('Removing reaction and poll listeners')
      socket.off('reaction_added', handleReactionAdded)
      socket.off('reaction_removed', handleReactionRemoved)
      socket.off('message_starred', handleStarred)
      // socket.off('poll_vote_update', handlePollVoteUpdate)
    }
  }, [socket])

  // Mark messages as read on initial load AND when new messages arrive
  useEffect(() => {
    if (!currentRoom || !messages.length || !document.hasFocus() || inBackground()) return

    const unreadMessages = messages
      .filter(
        msg =>
          msg.sender_id !== userId &&
          msg.status !== 'read' &&
          !markingInProgressRef.current.has(msg.id) // ← Don't mark if already in progress
      )
      .map(msg => msg.id)
      .filter(id => !id.toString().startsWith('temp-'))

    if (unreadMessages.length > 0) {
      // Mark as read after a short delay
      const timer = setTimeout(() => {
        if (inBackground()) return
        console.debug(
          '📖 Marking',
          unreadMessages.length,
          'messages as read (viewing room)'
        )

        // Add to in-progress set
        unreadMessages.forEach(id => markingInProgressRef.current.add(id))

        markMessagesAsRead(unreadMessages).catch(err =>
          console.error('Failed to mark as read:', err)
        ).finally(() => {
          // Remove from in-progress after API call completes
          setTimeout(() => {
            unreadMessages.forEach(id =>
              markingInProgressRef.current.delete(id)
            )
          }, 2000) // Keep in set for 2 seconds to prevent rapid re-marking
        })
      }, 1500)

      return () => clearTimeout(timer)
    }
  }, [messages, currentRoom, userId])

  // Listen for read receipts
  useEffect(() => {
    if (!socket) return

    const handleMessagesRead = data => {
      console.debug('📖 Received messages_read event:', data.message_ids.length)

      // Update messages where current user is the SENDER
      setMessages(prev => {
        const messageIdsSet = new Set(data.message_ids)
        let validMessageIds = []
        let hasChanges = false

        const updated = prev.map(msg => {
          // Only update if message needs updating
          if (messageIdsSet.has(msg.id) && msg.status !== 'read') {
            validMessageIds.push(msg.id)
            hasChanges = true
            return { ...msg, status: 'read' }
          }
          return msg
        })

        if (hasChanges) {
          console.debug(`📖 Marked ${validMessageIds.length} messages as read`)
        }

        // Only return new array if something actually changed
        return hasChanges ? updated : prev
      })
      if (roomListRef.current) {
        roomListRef.current.refreshRooms()
      }
    }

    socket.on('messages_read', handleMessagesRead)

    return () => {
      socket.off('messages_read', handleMessagesRead)
    }
  }, [socket, userId])

  // Listen for delivery receipts
  useEffect(() => {
    if (!socket) return

    const handleMessageDelivered = data => {
      console.debug('Message delivered')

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

  const handleAvatarUpload = async file => {
    try {
      const response = await uploadAvatar(file)
      // Socket.IO will broadcast the update, so just update local state
      setUserInfo(prev => ({
        ...prev,
        avatarUrl: response.data.avatar_url
      }))

      console.debug('✅ Avatar uploaded')
    } catch (err) {
      console.error('Failed to upload avatar:', err)
      throw err
    }
  }

  // Load messages when room changes
  useEffect(() => {
    setLoadingOlder(false)
    historyAnchor.current = null
    let disposed = false
    if (!currentRoom || !e2eeReady) return

    const setupRoom = async () => {
      setMessages([])
      setHasMoreMessages(true)

      // First, load room keys
      try {
        await loadRoomKeys()
      } catch {
        if (disposed) return
        setToast({ type: 'error', message: 'Room keys unavailable. Please reopen the room.' })
        return
      }

      if (disposed) return
      // Then load messages
      isInitialLoadRef.current = true
      await loadMessages(null, true)
    }

    setupRoom()
    return () => {
      disposed = true
      historyRequest.current?.abort()
      historyRequest.current = null
    }
  }, [currentRoom, e2eeReady, loadRoomKeys])

  // Auto-scroll to bottom for new messages
  useLayoutEffect(() => {
    const currentCount = messages.length
    const previousCount = previousMessageCountRef.current

    const anchor = historyAnchor.current
    if (anchor) {
      historyAnchor.current = null
      // Older messages are wanted, so the pending scroll to the newest one is not
      isInitialLoadRef.current = false
      if (anchor.node.isConnected) {
        anchor.container.scrollTop += anchor.node.getBoundingClientRect().top - anchor.top
      }
      previousMessageCountRef.current = currentCount
      return
    }

    // Initial load - scroll to bottom instantly
    if (isInitialLoadRef.current && currentCount > 0) {
      const timer = setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'instant' })
        isInitialLoadRef.current = false
        previousMessageCountRef.current = currentCount
        // On a touch screen this would open the keyboard over the messages
        if (!window.matchMedia('(pointer: coarse)').matches) {
          document.querySelector('.input-area textarea')?.focus()
        }
      }, 200)
      return () => clearTimeout(timer)
    }

    // Only scroll if new messages were added (not just updates like reactions/status)
    if (currentCount > previousCount) {
      const container = messagesContainerRef.current
      if (container) {
        const isNearBottom =
          container.scrollHeight -
            container.scrollTop -
            container.clientHeight <
          150

        // Only auto-scroll if user is near the bottom
        if (isNearBottom) {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
        }
      }
      previousMessageCountRef.current = currentCount
    }
  }, [messages])

  // const currentRoomTyping = (typingUsers[currentRoom] || []).filter(
  //   u => u !== username
  // )

  // Auto-scroll when typing indicator appears
  // useEffect(() => {
  //   const container = messagesContainerRef.current
  //   if (!container) return

  //   const isNearBottom =
  //     container.scrollHeight - container.scrollTop - container.clientHeight <
  //     120

  //   if (isNearBottom && currentRoomTyping.length > 0) {
  //     setTimeout(() => {
  //       messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  //     }, 100)
  //   }
  // }, [currentRoomTyping.length])

  useEffect(() => {
    const loadRoomSettings = async () => {
      const room = rooms.find(r => r.name === currentRoom)
      if (room) {
        setCurrentRoomMuted(room.notifications_muted || false)
      }
    }
    loadRoomSettings()
  }, [currentRoom, rooms])

  useEffect(() => {
    if (!socket) return

    const handleMessageEdited = async data => {
      // Update message in state if it's in current room
      if (data.room.name === currentRoom) {
        console.debug('📝 Message edited')
        let decrypted_message = await cryptoService.decryptGroupMessage(data, {
          ignoreCache: true
        })
        setMessages(prev =>
          prev.map(msg => {
            // Update the main message if it's the edited one
            if (msg.id === data.id) {
              return {
                ...msg,
                content: decrypted_message.content,
                is_edited: true,
                edited_at: data.edited_at
              }
            }

            // Update reply_to data if this message replies to the edited message
            if (msg.reply_to && msg.reply_to.id === data.id) {
              return {
                ...msg,
                reply_to: {
                  ...msg.reply_to,
                  content: decrypted_message.content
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
      console.debug('Message deleted')

      // Update message in state if it's in current room
      if (data.room.name === currentRoom) {
        setMessages(prev =>
          prev.map(msg =>
            msg.id === data.message_id
              ? {
                  ...msg,
                  content: '[This message was deleted]',
                  message: '[This message was deleted]',
                  message_type: 'deleted',
                  is_starred: false,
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

  // Listen for thread created events
  useEffect(() => {
    if (!socket) return

    const handleThreadCreated = data => {
      console.debug('Thread created')

      // Update message in state to mark as thread parent
      if (data.room === currentRoom) {
        setMessages(prev =>
          prev.map(msg =>
            msg.id === data.message_id
              ? {
                  ...msg,
                  is_thread_parent: true,
                  thread_reply_count: 0,
                  thread_last_reply_at: null
                }
              : msg
          )
        )
      }
    }

    socket.on('thread_created', handleThreadCreated)

    return () => {
      socket.off('thread_created', handleThreadCreated)
    }
  }, [socket, currentRoom])

  // Update thread reply counts when messages are sent to threads
  useEffect(() => {
    if (!socket) return

    const handleThreadMessageUpdate = data => {
      // Update parent message reply count if this is a thread message
      if (data.thread_id && data.room.name === currentRoom) {
        setMessages(prev =>
          prev.map(msg =>
            msg.id === data.thread_id
              ? {
                  ...msg,
                  thread_reply_count: (msg.thread_reply_count || 0) + 1,
                  thread_last_reply_at: data.timestamp
                }
              : msg
          )
        )
      }
    }

    socket.on('new_message', handleThreadMessageUpdate)

    return () => {
      socket.off('new_message', handleThreadMessageUpdate)
    }
  }, [socket, currentRoom])

  useEffect(() => {
    if (!socket) return
    const updateCall = ({ roomName, call }) =>
      setRooms(prev =>
        prev.map(room =>
          room.name === roomName ? { ...room, call: withStart(call) } : room
        )
      )
    socket.on('call_status', updateCall)
    return () => socket.off('call_status', updateCall)
  }, [socket])

  const roomMembers = rooms.find(room => room.name === currentRoom)?.members
  const roomWithCall = rooms.find(room => room.name === currentRoom && room.call)
  // Direct rooms are named dm_1_2, after the ids of the two people
  const dmPartner = currentRoomData?.room_type === 'dm' && allUsers.find(user =>
    user.id !== userId && currentRoomData.name.split('_').slice(1).includes(String(user.id)))
  const partnerName = dmPartner?.display_name
  const shownRoomData = useMemo(
    () => partnerName ? { ...currentRoomData, display_name: partnerName } : currentRoomData,
    [currentRoomData, partnerName]
  )
  const roomTitle = shownRoomData?.display_name || shownRoomData?.name
  const background = rooms.find(room => room.name === currentRoom)?.background ?? null
  const inRoomCall = rooms.some(room => room.call?.user_ids.includes(userId))
  // Why calls cannot be started now
  const callsBlocked = userInfo.softBan
    ? 'An administrator has restricted your account'
    : directCallWith || inRoomCall ? 'You are already in a call' : ''

  // Without the direct chats that nobody has written in. A server from before this does not say
  const startedRooms = rooms.filter(room => room.started !== false || room.name === currentRoom)

  // A search looks everywhere, so it ignores the filter
  const search = roomSearch.trim().toLowerCase()
  const filteredRooms = startedRooms.filter(room => search
    ? (room.display_name || room.name).toLowerCase().includes(search)
    : ROOM_FILTERS[roomFilter](room) || room.name === currentRoom)

  const findPeople = text => allUsers.filter(person =>
    person.id !== userId && [person.username, person.display_name].some(name =>
      name.toLowerCase().includes(text.trim().toLowerCase())))
  const visiblePeople = findPeople(userSearch)
  // Without those whose direct chat is among the results
  const foundPeople = search ? findPeople(search).filter(person => !filteredRooms.some(room =>
    room.room_type === 'dm' && room.members?.some(({ id }) => id === person.id))) : []
  const personShown = allUsers.find(person => person.id === shownPerson)
  const openCalls = rooms.filter(room =>
    room.call && room.name !== currentRoom && !room.call.user_ids.includes(userId))
  const callers = room => room.members
    .filter(member => room.call.user_ids.includes(member.id))
    .map(member => names.get(member.username) ?? member.username)
    .join(', ')

  const handleStartDM = async otherUserId => {
    const existing = rooms.find(room =>
      room.room_type === 'dm' && room.members?.some(({ id }) => id === otherUserId))
    if (existing) {
      setUserSearch('')
      setRoomSearch('')
      return handleRoomChange(existing)
    }
    try {
      const response = await createDM(otherUserId)
      const dmRoomName = response.data

      // Refresh rooms to include new DM
      if (roomListRef.current) {
        await roomListRef.current.refreshRooms()
      }

      // Switch to the DM
      setUserSearch('')
      setRoomSearch('')
      handleRoomChange(dmRoomName)
    } catch (err) {
      console.error('Failed to create DM:', err)
      setToast({
        message: err.response?.data?.detail,
        type: 'error'
      })
    }
  }

  const handleToggleMute = async () => {
    try {
      const response = await toggleRoomMute(currentRoom)
      setCurrentRoomMuted(response.data.muted)
      setRooms(prev => prev.map(room => room.name === currentRoom
        ? { ...room, notifications_muted: response.data.muted } : room))

      // Refresh room list
      if (roomListRef.current) {
        await roomListRef.current.refreshRooms()
      }
    } catch (err) {
      console.error('Failed to toggle mute:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to toggle mute',
        type: 'error'
      })
    }
  }

  const loadMessages = useCallback(
    async (beforeMessageId = null, isInitial = false) => {
      if (!currentRoom || historyRequest.current || (!isInitial && (!beforeMessageId || !hasMoreMessages))) return
      const request = new AbortController()
      historyRequest.current = request
      if (!isInitial) setLoadingOlder(true)
      try {
        const { data } = await getMessages(currentRoom, MESSAGES_CHUNK_SIZE, beforeMessageId, request.signal)
        const page = await cryptoService.decryptGroupMessages(data.messages)
        if (request.signal.aborted) return

        if (isInitial) {
          setMessages(page)
          setLastReadMessageId(data.last_read_message_id)
        } else if (page.length) {
          const container = messagesContainerRef.current
          const node = container?.querySelector('[data-message-id]')
          if (node) historyAnchor.current = { container, node, top: node.getBoundingClientRect().top }
          setMessages(prev => [...page, ...prev])
        }
        setHasMoreMessages(Boolean(data.has_more && page.length && page[0].id !== beforeMessageId))
        if (isInitial && !inBackground()) {
          markRoomAsRead(currentRoom).then(() => {
            roomListRef.current?.refreshRooms()
          }).catch(() => console.warn('Could not update read status'))
        }
        return true
      } catch (err) {
        if (request.signal.aborted) return
        if (err.response?.status !== 401) {
          setToast({ type: 'error', message: 'Could not load messages. Please try again.' })
        }
        if (err.response?.status === 401) {
          setToast({
            message:
              err.response?.data?.detail ||
              'Session expired. Please login again.',
            type: 'error'
          })
          onLogout()
          window.location.reload()
          cryptoService.clearMessageCache()
        }
      } finally {
        if (historyRequest.current === request) {
          historyRequest.current = null
          setLoadingOlder(false)
        }
      }
    },
    [currentRoom, hasMoreMessages]
  )

  useEffect(() => {
    if (!socket || Capacitor.getPlatform() !== 'android') return
    let disposed = false
    const resume = async () => {
      if (disposed || inBackground()) return
      if (!socket.connected) {
        socket.connect()
        return
      }
      roomListRef.current?.refreshRooms()
      if (!currentRoom || !e2eeReady || historyRequest.current) return
      try {
        await loadRoomKeys()
        if (!disposed && !inBackground()) await loadMessages(null, true)
      } catch {
        if (!disposed) setToast({ type: 'error', message: 'Could not refresh the conversation.' })
      }
    }
    const pauseListener = NativeApp.addListener('pause', () => { paused.current = true })
    const resumeListener = NativeApp.addListener('resume', () => {
      paused.current = false
      requestAnimationFrame(resume)
    })
    window.addEventListener('online', resume)
    socket.on('connect', resume)
    return () => {
      disposed = true
      pauseListener.then(listener => listener.remove())
      resumeListener.then(listener => listener.remove())
      window.removeEventListener('online', resume)
      socket.off('connect', resume)
    }
  }, [socket, currentRoom, e2eeReady, loadMessages, loadRoomKeys])

  const handleScrollEvent = useCallback(() => {
    const container = messagesContainerRef.current
    if (!container) return

    // Use ref instead of state for synchronous check
    if (
      container.scrollTop < 50 &&
      !historyRequest.current &&
      hasMoreMessages
    ) {
      const oldestMessageId = messages.length > 0 ? messages[0].id : null
      if (oldestMessageId) {
        loadMessages(messages[0].id)
      }
    }

    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current)
    }

    scrollTimeoutRef.current = setTimeout(() => {
      if (currentRoom && messages.length > 0 && document.hasFocus() && !inBackground()) {
        const unreadMessages = messages
          .filter(
            msg =>
              msg.sender_id !== userId &&
              msg.status !== 'read' &&
              !markingInProgressRef.current.has(msg.id) // ← Prevent duplicates
          )
          .map(msg => msg.id)
          .filter(id => !id.toString().startsWith('temp-'))

        if (unreadMessages.length > 0) {
          console.debug(
            '📖 Marking',
            unreadMessages.length,
            'messages as read (after scroll)'
          )

          unreadMessages.forEach(id => markingInProgressRef.current.add(id))
          markMessagesAsRead(unreadMessages).catch(err =>
            console.error('Failed to mark as read:', err)
          ).finally(() => {
            setTimeout(() => {
              unreadMessages.forEach(id =>
                markingInProgressRef.current.delete(id)
              )
            }, 2000)
          })
        }
      }
    }, 2000)
  }, [
    messages,
    hasMoreMessages,
    loadMessages,
    currentRoom,
    userId,
    messagesContainerRef
  ])

  // Clear the tracking set when changing rooms
  useEffect(() => {
    lastMarkedMessagesRef.current.clear()
  }, [currentRoom])

  // Attach scroll listener
  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container) return

    container.addEventListener('scroll', handleScrollEvent)
    return () => {
      container.removeEventListener('scroll', handleScrollEvent)
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current)
      }
    }
  }, [handleScrollEvent])

  const handleRoomChange = useCallback(room => {
    setActiveThread(null)
    setShowRoomSettings(false)
    setRoomSidebarOpen(false)
    setCurrentRoomData(room)
    setCurrentRoom(room?.name ?? null)
    if (room) setSidebarTab('rooms')
    else setMessages([])
  }, [])

  useEffect(() => {
    if (!android) return
    const listener = LocalNotifications.addListener('localNotificationActionPerformed', ({ notification }) => {
      const extra = notification?.extra
      if (extra?.userId === userId) {
        setSidebarTab('rooms')
        setNotificationRoom(extra.roomId)
        roomListRef.current?.refreshRooms()
      }
    })
    const pushListener = PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
      const route = notification?.data?.route
      if (typeof route !== 'string' || !/^[a-f0-9]{64}$/.test(route)) return
      setSidebarTab('rooms')
      setNotificationRoom(route)
      roomListRef.current?.refreshRooms()
    })
    return () => {
      listener.then(handle => handle.remove())
      pushListener.then(handle => handle.remove())
    }
  }, [userId])

  useEffect(() => {
    if (!firebase || !alerts) return
    let active = true
    const failed = error => {
      if (active) setToast({ type: 'error', message: error?.message || 'Push registration failed. Check the server and Firebase setup.' })
    }
    const listeners = [
      PushNotifications.addListener('registrationError', failed),
      PushNotifications.addListener('registration', async ({ value }) => {
        if (!active) return
        try {
          const { data } = await api.put('/push/device', { token: value, sound: soundEnabled, previews: true })
          if (!data?.registered) failed()
        } catch { failed() }
      })
    ]
    const register = async () => {
      await enableAlerts()
      if (active) await PushNotifications.register()
    }
    Promise.all(listeners).then(register).catch(failed)
    const retry = () => register().catch(failed)
    window.addEventListener('online', retry)
    return () => {
      active = false
      window.removeEventListener('online', retry)
      listeners.forEach(listener => listener.then(handle => handle.remove()))
    }
  }, [alerts, soundEnabled, userId])

  // Not in the background, where the open room can have unread messages too. Coming back loads the rooms again
  useEffect(() => {
    if (!firebase || !alerts || !e2eeReady || !rooms.length || inBackground()) return
    syncPreviews(rooms, currentRoom, name => cryptoService.exportGroupKey(name))
      .catch(error => console.warn('Could not update message previews:', error.message))
  }, [rooms, currentRoom, alerts, e2eeReady])

  useEffect(() => {
    if (!notificationRoom) return
    const room = rooms.find(item => item.id === notificationRoom || item.push_route === notificationRoom)
    if (!room) return
    setNotificationRoom(null)
    handleRoomChange(room)
  }, [rooms, notificationRoom, handleRoomChange])

  useEffect(() => {
    if (!document.documentElement.classList.contains('android')) return
    const back = event => {
      const options = document.querySelector('.expand-input-actions-btn.expanded')
      if (showKeyBackup) setShowKeyBackup(false)
      else if (showRoomActions) setShowRoomActions(false)
      else if (options) options.click()
      else if (activeThread) setActiveThread(null)
      else if (roomSidebarOpen) setRoomSidebarOpen(false)
      else if (showRoomSettings) setShowRoomSettings(false)
      else if (sidebarTab !== 'rooms') setSidebarTab('rooms')
      else if (currentRoom) handleRoomChange(null)
      else return
      event.preventDefault()
    }
    window.addEventListener('spindley-back', back)
    return () => window.removeEventListener('spindley-back', back)
  }, [activeThread, currentRoom, handleRoomChange, roomSidebarOpen, showKeyBackup,
    showRoomActions, showRoomSettings, sidebarTab])

  const handleMessageSent = (optimisticMessage, clientMessageIdToRemove) => {
    if (clientMessageIdToRemove) {
      // Remove failed optimistic message
      setMessages(prev =>
        prev.filter(m => m.client_message_id !== clientMessageIdToRemove)
      )
    } else if (optimisticMessage) {
      // Add optimistic message
      setMessages(prev => [...prev, optimisticMessage])
    }
  }

  const handleStartThread = async message => {
    try {
      await createThread(message.id, '')
      setShowRoomSettings(false)
      setRoomSidebarOpen(false)
      setActiveThread(message)
      setToast({
        message: 'Thread created',
        type: 'success'
      })
    } catch (err) {
      console.error('Failed to create thread:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to create thread',
        type: 'error'
      })
    }
  }

  const handleOpenThread = async message => {
    if (currentRoom !== message.room.name) {
      const messageRoom = rooms.find(room => room.name === message.room.name)
      handleRoomChange(messageRoom)
    }
    const decryptedMessage = await cryptoService.decryptGroupMessage(message)
    setShowRoomSettings(false)
    setRoomSidebarOpen(false)
    setActiveThread(decryptedMessage)
  }

  const openList = () => {
    handleRoomChange(null)
    setSidebarTab('rooms')
  }

  const handleCloseThread = () => {
    setActiveThread(null)
  }

  const handleCallUser = targetUsername => {
    if (voiceCallRef.current) {
      voiceCallRef.current.startCall(targetUsername)
    }
  }

  const RoomName = dmPartner ? 'button' : 'div'
  const peopleActions = {
    callsBlocked, directCallWith, onMessage: handleStartDM, onCall: handleCallUser, onShow: setShownPerson
  }

  // if (currentRoom && loading && messages.length === 0) {
  //   return (
  //     <div className='chat-container'>
  //       <div className='loading'>Loading messages...</div>
  //     </div>
  //   )
  // }

  const roomActionsRef = useRef(null)
  useEffect(() => {
    setShowRoomActions(false)
  }, [currentRoom])
  useEffect(() => {
    if (!showRoomActions) return
    const dismiss = event => {
      if (!roomActionsRef.current?.contains(event.target)) setShowRoomActions(false)
    }
    const escape = event => {
      if (event.key === 'Escape') {
        setShowRoomActions(false)
        roomActionsRef.current?.querySelector('.chat-header-expand-actions-btn')?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [showRoomActions])

  return (
    <NamesContext value={names}>
    <div
      className='chat-container'
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <ResizablePanel side='left' label='Navigation'>
      <div className={`sidebar ${currentRoom ? '' : 'sidebar-open'}`}>
        <div className='sidebar-header'>
          {sidebarTab === 'rooms' ? (
            <>
              <button className='logo' onClick={() => handleRoomChange(null)} aria-label='Spindley home' title='Spindley home'>
                <SpindleMark size={26} />
              </button>
              <h1>Chats</h1>
              <button className='new-chat-btn' title='New chat' onClick={() => setSidebarTab('users')}>
                <SquarePen size={20} /> <span>New chat</span>
              </button>
            </>
          ) : (
            <>
              <button className='sidebar-back' aria-label='Back to chats' autoFocus onClick={() => setSidebarTab('rooms')}>
                <ArrowLeft size={22} />
              </button>
              <h1>{sidebarTab === 'users' ? 'New chat' : 'You'}</h1>
            </>
          )}
        </div>
        <AppUpdate />

        {sidebarTab === 'rooms' && (
          <>
            <div className='search-bar'>
              <Search size={16} />
              <input
                type='text'
                aria-label='Search chats and people' placeholder='Search chats and people'
                value={roomSearch}
                onChange={e => setRoomSearch(e.target.value)}
              />
              {roomSearch && (
                <button
                  className='clear-search' aria-label='Clear search'
                  onClick={() => setRoomSearch('')}
                >
                  <X size={16} />
                </button>
              )}
            </div>
            {!search && (
              <div className='room-filters' role='group' aria-label='Show'>
                {Object.keys(ROOM_FILTERS).map(name => (
                  <button key={name} aria-pressed={roomFilter === name} onClick={() => setRoomFilter(name)}>{name}</button>
                ))}
              </div>
            )}
            {openCalls.map(room => (
              <div className='call-card' key={room.name}>
                <Phone size={20} aria-hidden />
                <div>
                  <strong>{room.display_name}</strong>
                  <small>{callers(room)} · <CallTimer since={room.call.since} /></small>
                </div>
                <button disabled={Boolean(callsBlocked)} title={callsBlocked || `Join the call in ${room.display_name}`}
                  onClick={() => {
                    // During the tap, or phones keep the sound off
                    groupCallRef.current.startCall(false, room.name)
                    handleRoomChange(room)
                  }}>
                  Join
                </button>
              </div>
            ))}
          </>
        )}
        {/* Always here, so that the list stays current and rooms can be created from New chat */}
        <RoomList
          ref={roomListRef}
          hidden={sidebarTab !== 'rooms'}
          roomChanges={roomChanges}
          currentRoom={currentRoom}
          onRoomChange={room => {
            setRoomSearch('')
            handleRoomChange(room)
          }}
          userId={userId}
          onRoomsLoaded={loaded =>
            setRooms(loaded.map(room => ({ ...room, call: withStart(room.call) })))
          }
          empty={search ? !foundPeople.length && 'No matching chats or people'
            : roomFilter === 'Unread' ? 'You are all caught up' : 'No chats yet'}
          rooms={filteredRooms}
          users={allUsers}
          onThreadClick={handleOpenThread}
        >
          {foundPeople.length > 0 && (
            <div className='online-users'><PeopleList people={foundPeople} {...peopleActions} /></div>
          )}
        </RoomList>

        {sidebarTab === 'users' && (
          <div className='tab-content'>
            {/* Search bar for users */}
            <div className='search-bar'>
              <Search size={16} />
              <input
                type='text'
                aria-label='Search people' placeholder='Search people'
                value={userSearch}
                onChange={e => setUserSearch(e.target.value)}
              />
              {userSearch && (
                <button
                  className='clear-search' aria-label='Clear search'
                  onClick={() => setUserSearch('')}
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <button className='new-group-btn' title='Create a Room' aria-haspopup='dialog'
              onClick={() => roomListRef.current?.openCreateRoom()}>
              <Plus size={18} aria-hidden /> Create a room
            </button>

            <div className='online-users'>
              {!visiblePeople.length && <p className='no-rooms' role='status'>
                {userSearch.trim() ? 'No matching people' : 'Other members will appear here when they join.'}
              </p>}
              <PeopleList people={visiblePeople} {...peopleActions} />
            </div>
          </div>
        )}

        {sidebarTab === 'you' && (
          <UserTab
            alerts={alerts}
            onAlertsChange={async enabled => {
              try {
                if (enabled) await enableAlerts()
                else {
                  if (firebase) {
                    await api.delete('/push/device')
                    await PushNotifications.unregister()
                    await clearPreviews()
                  }
                  await LocalNotifications.removeAllDeliveredNotifications()
                }
                localStorage.setItem(preference(userId), enabled ? 'on' : 'off')
                setAlerts(enabled)
              } catch (error) {
                setToast({ type: 'error', message: error.message })
              }
            }}
            person={{ ...me, avatar_url: userInfo.avatarUrl }}
            onAvatarUpload={handleAvatarUpload}
            onProfileChange={change => setAllUsers(prev =>
              prev.map(user => user.id === userId ? { ...user, ...change } : user))}
            soundEnabled={soundEnabled}
            onSoundChange={enabled => {
              setSoundEnabled(enabled)
              localStorage.setItem('messageSounds', enabled ? 'on' : 'off')
            }}
            onBackup={() => setShowKeyBackup(true)}
            onSignOut={() => onLogout('current')}
            setToast={setToast}
            stats={activityStats}
          />
        )}

        {sidebarTab === 'you' && (
          <div className='sidebar-footer'>
            <Roadmap />
            <FAQ />
            <a className='roadmap-button github-link' href={REPOSITORY} target='_blank' rel='noreferrer' title='Spindley on GitHub'>
              <Github size={24} /> GitHub
            </a>
            <small className='app-version'>Version {import.meta.env.APP_VERSION}</small>
          </div>
        )}

        {sidebarTab === 'rooms' && (
          <button className='profile-btn' title='Your profile and settings' onClick={() => {
            loadActivityStats()
            setSidebarTab('you')
          }}>
            <span className='user-icon-wrapper'>
              <Avatar avatarUrl={userInfo.avatarUrl} username={username} size='medium' />
              <StatusDot person={me} />
            </span>
            <span className='profile-btn-text'>
              <strong>{me.display_name}</strong>
              <small>{statusLabel(me)}</small>
            </span>
          </button>
        )}
      </div>

      </ResizablePanel>
      <div className='chat-main'>
        {showKeyWarning && (
          <KeyWarning
            onBackupClick={handleBackupClick}
            onDismiss={handleDismissWarning}
          />
        )}
        {!currentRoom ? (
          <WelcomePage
            username={me.display_name}
            openSidebar={setSidebarTab}
            onRoomSelect={handleRoomChange}
            rooms={startedRooms}
          />
        ) : (
          <>
            <div className='chat-header'>
              <button
                className='mobile-menu-btn mobile-only' aria-label='Back to chats'
                onClick={openList}
              >
                <ArrowLeft size={24} />
              </button>
              <div className='chat-header-container'>
                <div className='chat-header-buttons'>
                  <div className='room-settings-container'>
                    <RoomName className='room-name' {...dmPartner && {
                      title: `About ${roomTitle}`, onClick: () => setShownPerson(dmPartner.id)
                    }}>
                      <Avatar
                        avatarUrl={currentRoomData.avatar_url}
                        username={roomTitle}
                        size='medium'
                        className={currentRoomData.room_type === 'dm' ? '' : 'group-avatar'}
                      />
                      <div className='room-title'>
                        <span>{roomTitle}</span>
                        {dmPartner ? (
                          <small className='person-status'>{statusLabel(dmPartner)}</small>
                        ) : roomMembers && (
                          <small className='person-status'>
                            {roomMembers.length} {roomMembers.length === 1 ? 'member' : 'members'}
                          </small>
                        )}
                      </div>
                    </RoomName>
                    {/* {currentRoomTyping.length > 0 &&
                      (currentRoomData.room_type === 'dm' ? (
                        'is typing...'
                      ) : (
                        <div className='typing-indicator-header'>
                          {currentRoomTyping.length === 1
                            ? `${currentRoomTyping[0]} is typing...`
                            : currentRoomTyping.length === 2
                            ? `${currentRoomTyping[0]} and ${currentRoomTyping[1]} are typing...`
                            : `${currentRoomTyping.length} people are typing...`}
                        </div>
                      ))} */}
                  </div>
                </div>
                <div className='chat-header-actions-container' ref={roomActionsRef}>
                  {currentRoom !== 'general' && (
                    <button className='chat-header-expand-actions-btn'
                      title='Room actions' aria-expanded={showRoomActions}
                      aria-controls='room-actions'
                      onClick={() => setShowRoomActions(open => !open)}>
                      <Ellipsis size={20} />
                    </button>
                  )}
                  <div id='room-actions' role='group' aria-label='Room controls'
                    className={`chat-header-actions${showRoomActions ? ' expanded' : ''}`}
                    onClick={event => {
                      if (event.target.closest('button')) setShowRoomActions(false)
                    }}>
                      {currentRoom !== 'general' && (
                        <div ref={setCallButtonSlot} className='group-video-call' />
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
                          aria-expanded={showRoomSettings}
                          onClick={() => {
                            setActiveThread(null)
                            setRoomSidebarOpen(false)
                            setShowRoomSettings(open => !open)
                          }}
                          title='Room settings'
                        >
                          <Settings
                            size={18}
                            style={{ verticalAlign: 'middle' }}
                          />
                        </button>
                      )}
                  </div>
                </div>
                <button
                  className='room-sidebar-toggle-btn'
                  onClick={() => { setActiveThread(null); setShowRoomSettings(false); setRoomSidebarOpen(!roomSidebarOpen) }}
                  title={
                    roomSidebarOpen ? 'Close room sidebar' : 'Open room sidebar'
                  }
                >
                  {roomSidebarOpen ? (
                    <PanelRightClose
                      size={18}
                      style={{ verticalAlign: 'middle' }}
                    />
                  ) : (
                    <PanelRightOpen
                      size={18}
                      style={{ verticalAlign: 'middle' }}
                    />
                  )}
                </button>
              </div>
            </div>

            {roomWithCall && !roomWithCall.call.user_ids.includes(userId) && (
              <div className='call-banner'>
                <Phone size={18} />
                <p>
                  <span role='status'>
                    {callers(roomWithCall)}{' '}
                    in a call
                  </span>{' '}
                  · <CallTimer since={roomWithCall.call.since} />
                </p>
                <button
                  onClick={() => groupCallRef.current.startCall(false)}
                  disabled={Boolean(callsBlocked)}
                  title={callsBlocked || 'Join by voice'}
                >
                  <Headset size={18} /> Join
                </button>
                <button
                  onClick={() => groupCallRef.current.startCall(true)}
                  disabled={Boolean(callsBlocked)}
                  title={callsBlocked || 'Join with video'}
                >
                  <Video size={18} /> Join
                </button>
              </div>
            )}

            <ChatMessages
              messages={messages}
              loadingOlder={loadingOlder}
              chatInputRef={chatInputRef}
              hasMoreMessages={hasMoreMessages}
              onLoadOlder={() => loadMessages(messages[0]?.id)}
              currentRoomData={shownRoomData}
              background={background}
              userId={userId}
              username={username}
              allUsers={memoizedAllUsers}
              lastReadMessageId={lastReadMessageId}
              currentRoom={currentRoom}
              onStartThread={handleStartThread}
              onOpenThread={handleOpenThread}
              messagesEndRef={messagesEndRef}
              messagesContainerRef={messagesContainerRef}
              socket={socket}
              setToast={setToast}
            />
          </>
        )}
        {/* Kept while the list of chats is open, or going back would lose what is written or recorded */}
        <div style={{ display: currentRoom ? 'contents' : 'none' }}>
          <ChatInput
            ref={chatInputRef}
            currentRoom={currentRoom}
            currentRoomData={shownRoomData}
            socket={socket}
            userId={userId}
            username={username}
            userInfo={userInfo}
            allUsers={memoizedAllUsers}
            mediaTypes={mediaTypes}
            setToast={setToast}
            messagesEndRef={messagesEndRef}
            roomKeyVersion={roomKeyVersion}
            onMessageSent={handleMessageSent}
            messages={messages}
            members={roomMembers}
          />
        </div>
        {socket && (
          <GroupVideoCall
            socket={socket}
            username={username}
            userId={userId}
            roomName={currentRoom}
            rooms={rooms}
            buttonSlot={callButtonSlot}
            onStart={() => setShowRoomActions(false)}
            busy={callsBlocked}
            output={callOutput}
            ref={groupCallRef}
          />
        )}
      </div>
      {currentRoom && currentRoomData && showRoomSettings && (
        <ResizablePanel side='right' label='Room settings'>
          <RoomSettings
            key={currentRoom}
            roomData={shownRoomData}
            background={background}
            allUsers={allUsers}
            onShowPerson={setShownPerson}
            setToast={setToast}
            onClose={() => {
              setShowRoomSettings(false)
              const trigger = document.querySelector('.room-settings-btn')
              if (trigger?.offsetWidth) trigger.focus()
              else document.querySelector('.chat-header-expand-actions-btn')?.focus()
            }}
            onRoomUpdate={(name, change) => {
              roomChanges.current++
              setCurrentRoomData(room => room?.name === name ? { ...room, ...change } : room)
              setRooms(prev => prev.map(room => room.name === name ? { ...room, ...change } : room))
            }}
          />
        </ResizablePanel>
      )}

      {personShown && (
        <PersonCard
          person={personShown}
          rooms={rooms}
          callsBlocked={callsBlocked}
          onMessage={id => { setShownPerson(null); handleStartDM(id) }}
          onCall={name => { setShownPerson(null); handleCallUser(name) }}
          onRoom={room => { setShownPerson(null); handleRoomChange(room) }}
          onClose={() => setShownPerson(null)}
        />
      )}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
      {showKeyBackup && (
        <KeyBackup userId={userId} onClose={() => setShowKeyBackup(false)} />
      )}
      <E2EESetupModal
        isOpen={showE2EESetup}
        currentAttempt={e2eeSetupAttempt}
        maxAttempts={3}
      />
      {currentRoom && roomSidebarOpen && (
        <ResizablePanel side='right' label='Room details'>
        <RoomSidebar
          isOpen={roomSidebarOpen}
          onClose={() => setRoomSidebarOpen(false)}
          messages={messages}
          hasMoreMessages={hasMoreMessages}
          loadingOlder={loadingOlder}
          onLoadMoreMessages={loadMessages}
          onOpenThread={handleOpenThread}
          socket={socket}
          currentRoom={currentRoom}
          allUsers={allUsers}
        />
        </ResizablePanel>
      )}
      {activeThread && (
        <ResizablePanel side='right' label='Thread'>
        <ThreadView
          parentMessage={activeThread}
          currentRoom={currentRoom}
          currentRoomData={shownRoomData}
          members={roomMembers}
          userId={userId}
          username={username}
          userInfo={userInfo}
          allUsers={allUsers}
          mediaTypes={mediaTypes}
          setToast={setToast}
          socket={socket}
          roomKeyVersion={roomKeyVersion}
          onClose={handleCloseThread}
        />
        </ResizablePanel>
      )}
      {/* Outside the sidebar, which is hidden on phones */}
      {socket && (
        <VoiceCall
          socket={socket}
          username={username}
          onPeerChange={setDirectCallWith}
          output={callOutput}
          // In the background, the notification rings
          silent={() => callsAreSilent(me.status) || Boolean(firebase && alerts && inBackground())}
          ref={voiceCallRef}
        />
      )}
    </div>
    </NamesContext>
  )
}

export default Chat
