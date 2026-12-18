import React, {
  useState,
  useEffect,
  useRef,
  useLayoutEffect,
  useCallback,
  useMemo
} from 'react'
import io from 'socket.io-client'

import {
  Bell,
  BellOff,
  Hash,
  LogOut,
  Menu,
  PhoneOutgoing,
  Search,
  Settings,
  Shield,
  Users,
  X,
  Plus,
  MessageSquareLock,
  PanelRightOpen,
  PanelRightClose
} from 'lucide-react'

import {
  createDM,
  getActivityStats,
  getAllUsersStatus,
  getCurrentUser,
  getMediaTypes,
  getMessages,
  getRooms,
  markMessagesAsRead,
  markRoomAsRead,
  toggleRoomMute,
  updatePublicKey,
  getUserPublicKey,
  getRoomKeys,
  updateRoomKeys,
  getRoomMembers,
  createThread
} from '../services/api'

import './Chat.css'
import { uploadAvatar } from '../services/api'
import Avatar from './Avatar'
import AvatarUpload from './AvatarUpload'
import ChatInput from './ChatInput'
import ChatMessages from './ChatMessages'
import cryptoService from '../services/crypto'
import E2EESetupModal from './E2EESetupModal'
import GroupVideoCall from './GroupVideoCall'
import KeyBackup from './KeyBackup'
import KeyWarning from './KeyWarning'
import Roadmap from './Roadmap'
import FAQ from './FAQ'
import RoomList from './RoomList'
import RoomSettings from './RoomSettings'
import Toast from './Toast'
import Utils from './Utils'
import VoiceCall from './VoiceCall'
import WelcomePage from './WelcomePage'
import RoomSidebar from './RoomSidebar'
import ThreadView from './ThreadView'
import { getSocketUrl } from '../config'

const MESSAGES_CHUNK_SIZE = 50

function Chat ({ username, userId, token, onLogout, onE2EEVerified }) {
  console.debug('🔴 Chat component rendered')
  const [messages, setMessages] = useState([])
  const [allUsers, setAllUsers] = useState([])
  const [userInfo, setUserInfo] = useState({
    username,
    userId,
    avatarUrl: null
  })
  const [socket, setSocket] = useState(null)
  const [mediaTypes, setMediaTypes] = useState([])
  const [hasMoreMessages, setHasMoreMessages] = useState(true)
  const [currentRoom, setCurrentRoom] = useState(null)
  const [currentRoomData, setCurrentRoomData] = useState(null)
  const [rooms, setRooms] = useState([])
  const [activityStats, setActivityStats] = useState(null)
  const [lastReadMessageId, setLastReadMessageId] = useState(null)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [currentRoomMuted, setCurrentRoomMuted] = useState(false)
  const [showRoomSettings, setShowRoomSettings] = useState(false)
  const [showRoomActions, setShowRoomActions] = useState(false)
  const [toast, setToast] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [touchStart, setTouchStart] = useState(null)
  const [touchEnd, setTouchEnd] = useState(null)
  const [sidebarTab, setSidebarTab] = useState('rooms')
  const [roomSearch, setRoomSearch] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [roomSidebarOpen, setRoomSidebarOpen] = useState(false)
  const [e2eeReady, setE2eeReady] = useState(false)
  const [showKeyBackup, setShowKeyBackup] = useState(false)
  const [showKeyWarning, setShowKeyWarning] = useState(false)
  const [showE2EESetup, setShowE2EESetup] = useState(false)
  const [e2eeSetupAttempt, setE2eeSetupAttempt] = useState(0)
  const [activeThread, setActiveThread] = useState(null)
  const [threads, setThreads] = useState({})

  const loadingMoreRef = useRef(false) // Synchronous flag to prevent race conditions
  const scrollTimeoutRef = useRef(null)
  const lastMarkedMessagesRef = useRef(new Set())
  const markingInProgressRef = useRef(new Set())

  const messagesEndRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const roomListRef = useRef(null)
  const voiceCallRef = useRef(null)
  const previousScrollHeightRef = useRef(0)
  const isInitialLoadRef = useRef(true)
  const notificationSoundRef = useRef(null)
  const onlineUsersRef = useRef(null)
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
    console.debug('👉 Selecting room:', room.name)
    handleRoomChange(room)
    // Close sidebar on mobile after selecting room
    if (window.innerWidth <= 768) {
      setSidebarOpen(false)
    }
  }

  // Initialize E2EE on mount
  useEffect(() => {
    const initE2EE = async () => {
      try {
        console.debug('🔐 Initializing E2EE...')

        // Initialize IndexedDB
        await cryptoService.initDB()

        // Try to load existing private key
        let privateKey = await cryptoService.loadPrivateKey(userId)

        if (!privateKey) {
          // Generate new key pair
          console.debug('🔑 Generating new key pair...')
          await cryptoService.generateKeyPair()

          // Save private key locally
          await cryptoService.savePrivateKey(userId)

          // Upload public key to server
          const publicKeyBase64 = await cryptoService.exportPublicKey()
          await updatePublicKey(publicKeyBase64)
          console.debug('✅ Keys generated and uploaded')
        } else {
          console.debug('✅ Existing keys loaded')
        }

        setE2eeReady(true)

        // Mark E2EE as verified and persist credentials to localStorage
        // Only call once - check if already verified to prevent infinite loop
        const alreadyVerified = localStorage.getItem('e2ee_verified') === 'true'
        if (onE2EEVerified && !alreadyVerified) {
          console.debug(
            '✅ E2EE verified, persisting credentials to localStorage'
          )
          onE2EEVerified(userId, username, token)
        }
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
  }, [userId, username, token, onE2EEVerified])

  // Load room encryption keys when room changes
  const loadRoomKeys = useCallback(async () => {
    if (!currentRoom || !e2eeReady) return

    console.debug('  🔑 Loading keys for room:', currentRoom)

    if (cryptoService.groupKeys[currentRoom]) {
      console.debug('  ✅ Room key already in memory')
      return
    }

    try {
      let response = await getRoomKeys(currentRoom)

      // If needs_setup but room already has members, retry a few times
      // (keys might be uploading from another client during rotation)
      if (
        response.data.needs_setup &&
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
        const updateResponse = await updateRoomKeys(currentRoom, encryptedKeys)

        // Check if we lost the race to another client
        if (updateResponse.data.was_first === false) {
          console.debug(
            '    ⚠️ Another client initialized keys first, fetching...'
          )
          // Retry to get the keys that were set by the other client
          const retryResponse = await getRoomKeys(currentRoom)
          if (retryResponse.data.encrypted_key) {
            const groupKey = await cryptoService.decryptGroupKey(
              retryResponse.data.encrypted_key
            )
            cryptoService.groupKeys[currentRoom] = groupKey
            await cryptoService.saveGroupKey(currentRoom, groupKey)
            console.debug('    ✅ Room key retrieved after race condition')
          }
        } else {
          // We won the race, use our generated key
          cryptoService.groupKeys[currentRoom] = groupKey
          await cryptoService.saveGroupKey(currentRoom, groupKey)
          console.debug('    ✅ Room encryption setup complete')
        }
      } else if (response.data.encrypted_key) {
        console.debug('  🔓 Decrypting shared key...')

        const groupKey = await cryptoService.decryptGroupKey(
          response.data.encrypted_key
        )
        cryptoService.groupKeys[currentRoom] = groupKey
        await cryptoService.saveGroupKey(currentRoom, groupKey)

        console.debug('  ✅ Room key loaded and saved')
      } else {
        console.warn('  ⚠️ No encrypted key available for room')
      }
    } catch (error) {
      console.error('  ❌ Failed to load room keys:', error)
      console.error('    Error details:', error.message)
      throw error
    }
  }, [currentRoom, currentRoomData, e2eeReady])

  useEffect(() => {
    if (!socket) return

    const handleKeyRotation = async data => {
      console.debug('🔄 Room key rotation needed:', data.room_name)

      // Fetch fresh room list to check membership
      let rooms_data
      try {
        //  if (roomListRef.current) {
        //     const rooms = roomListRef.current.getRooms()
        //  }
        rooms_data = await getRooms()
      } catch (err) {
        setToast({
          message: err.response?.data?.detail || 'Failed to fetch room list',
          type: 'error'
        })
      }
      const freshRooms = rooms_data.data.rooms
      setRooms(freshRooms)

      // Check if we're a member of this room (using fresh data)
      const isRoomMember = freshRooms.some(r => r.name === data.room_name)

      if (!isRoomMember) {
        console.debug('⏭️  Ignoring rotation for room we are not a member of')
        return
      }
      try {
        // Check if current user is the room owner (should rotate keys)
        // IMPORTANT: Use freshRooms data, NOT currentRoomData (which might be for a different room)
        const roomData = freshRooms.find(r => r.name === data.room_name)
        const isOwner = roomData?.created_by === userId

        // Check if we've already loaded keys for this room
        const hasLoadedKeys =
          cryptoService.groupKeys[data.room_name] ||
          cryptoService.groupKeyHistory[data.room_name]?.length > 0

        // Non-owners can skip rotation if they haven't loaded keys yet
        // They'll fetch the new key when they open the room
        // BUT owners must ALWAYS handle rotation (they generate the new keys)
        if (!isOwner && !hasLoadedKeys) {
          console.debug(
            '⏭️  Skipping rotation - will fetch key when room is opened'
          )
          return
        }

        if (isOwner) {
          console.debug('🔑 I am the owner, generating new key...')

          // If we don't have the old key loaded, load it first to preserve history
          if (!hasLoadedKeys) {
            console.debug('📥 Loading old key first to preserve history...')
            try {
              const response = await getRoomKeys(data.room_name)
              if (response.data.encrypted_key) {
                const oldKey = await cryptoService.decryptGroupKey(
                  response.data.encrypted_key
                )
                // Save old key (don't use rotateGroupKey yet - just set it)
                cryptoService.groupKeys[data.room_name] = oldKey
                await cryptoService.saveGroupKey(data.room_name, oldKey)
                console.debug('✅ Old key loaded successfully')
              }
            } catch (err) {
              console.warn('Could not load old key, continuing anyway:', err)
            }
          }

          // Generate new group key
          const newGroupKey = await cryptoService.generateGroupKey()

          // Get all member public keys
          const membersResponse = await getRoomMembers(data.room_name)
          const memberPublicKeys = {}

          for (const member of membersResponse.data.members) {
            try {
              const keyResponse = await getUserPublicKey(member.id)
              memberPublicKeys[member.id] = keyResponse.data.public_key
            } catch (err) {
              console.warn(`Could not get public key for user ${member.id}`)
            }
          }

          // Encrypt for all members
          const encryptedKeys = await cryptoService.encryptGroupKeyForMembers(
            newGroupKey,
            memberPublicKeys
          )

          // Upload to server
          await updateRoomKeys(data.room_name, encryptedKeys)

          // Update local key (and save old key to history)
          await cryptoService.rotateGroupKey(data.room_name, newGroupKey)

          console.debug('✅ Room keys rotated successfully (owner)')
        } else {
          console.debug('🔑 Fetching new key from server...')

          // Non-owners: fetch the new key from server
          // Wait a bit for owner to upload the key
          await new Promise(resolve => setTimeout(resolve, 1500))

          const response = await getRoomKeys(data.room_name)
          if (response.data.encrypted_key) {
            try {
              const newGroupKey = await cryptoService.decryptGroupKey(
                response.data.encrypted_key
              )

              // Rotate (save old key to history, set new as current)
              await cryptoService.rotateGroupKey(data.room_name, newGroupKey)
              console.debug('✅ New room key fetched and rotated')
            } catch (decryptError) {
              console.error('❌ Failed to decrypt new room key:', decryptError)
              console.error(
                '   This might happen if private key is not initialized'
              )
              throw decryptError
            }
          } else {
            console.warn('⚠️ No encrypted key received from server')
          }
        }

        // Note: Old messages remain encrypted with old key (E2EE limitation)
        // New messages will use the new key
        // We keep the decryption cache so old messages remain readable

        // Show toast
        const action = data.new_member_username
          ? `${data.new_member_username} joined`
          : `${data.removed_member_username} was removed`
        setToast({
          message: `${action}. Encryption keys updated.`,
          type: 'info'
        })
      } catch (error) {
        console.error('Failed to rotate keys:', error)
        setToast({
          message:
            'Failed to update encryption keys. Some messages may not be readable.',
          type: 'error'
        })
      }
    }

    socket.on('room_key_rotation_needed', handleKeyRotation)

    return () => {
      socket.off('room_key_rotation_needed', handleKeyRotation)
    }
  }, [socket, userId, currentRoomData, rooms, currentRoom, messages])

  // Load all saved group keys on startup
  useEffect(() => {
    const loadSavedKeys = async () => {
      if (!e2eeReady) return

      try {
        console.debug('📦 Loading saved group keys from IndexedDB...')
        const groupKeys = await cryptoService.loadAllGroupKeys()
        cryptoService.groupKeys = groupKeys
        console.debug(
          `✅ Loaded ${Object.keys(groupKeys).length} saved group keys.`
        )
      } catch (error) {
        console.error('Failed to load saved group keys:', error)
      }
    }

    loadSavedKeys()
  }, [e2eeReady])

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
        console.debug('Could not play notification sound:', err)
      })
    }
  }, [soundEnabled])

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
            message: `${data.username} left ${data.room_name}`,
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
        setUserInfo({
          username: userResponse.data.username,
          userId: userResponse.data.id,
          avatarUrl: userResponse.data.avatar_url
        })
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
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    })

    newSocket.on('connect', () => {
      console.debug('✅ Connected to server')
      newSocket.emit('user_connected', { username, user_id: userId })
    })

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
            room.members.some(member => member.id === userId)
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
      console.debug('🔌 Disconnected:', reason)
      cryptoService.clearMessageCache()
    })

    setSocket(newSocket)

    return () => {
      console.debug('🧹 Cleaning up socket connection')
      cryptoService.clearMessageCache()
      newSocket.off('connect')
      newSocket.off('users_updated')
      newSocket.off('avatar_updated')
      // newSocket.off('user_typing')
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
    if (!socket) return

    const handleNewMessage = async data => {
      if (!data.room.member_user_ids.includes(userId)) {
        console.debug('⏭️ Ignoring message for room we are not a member of')
        return
      }

      console.debug('📨 New message')
      if (data.room.name === currentRoom) {
        // Skip thread messages from main chat - they should only appear in ThreadView
        // But don't return early, we still need to handle other side effects
        if (!data.thread_id) {
          // Decrypt message before displaying

          let possiblyDecryptedMessage = { ...data }

          // Only decrypt if NOT our own message AND it's a text message
          if (
            (data.sender_id !== userId && data.message_type === 'text') ||
            data.message_type === 'poll'
          ) {
            possiblyDecryptedMessage = await cryptoService.decryptGroupMessage(
              data
            )
          }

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
                ...possiblyDecryptedMessage,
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
        } // End of !data.thread_id check
      } else {
        // Message in a different room
        if (data.sender_id !== userId) {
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
      setRooms(prev => {
        return prev.map(room => {
          if (room.name === data.room.name) {
            return {
              ...room,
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

    socket.off('new_message')
    socket.on('new_message', handleNewMessage)

    return () => {
      socket.off('new_message', handleNewMessage)
    }
  }, [socket, currentRoom, userId, playNotificationSound, currentRoomMuted])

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
    // socket.on('poll_vote_update', handlePollVoteUpdate)

    return () => {
      console.log('Removing reaction and poll listeners')
      socket.off('reaction_added', handleReactionAdded)
      socket.off('reaction_removed', handleReactionRemoved)
      // socket.off('poll_vote_update', handlePollVoteUpdate)
    }
  }, [socket])

  // Mark messages as read on initial load AND when new messages arrive
  useEffect(() => {
    if (!currentRoom || !messages.length || !document.hasFocus()) return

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
        console.debug(
          '📖 Marking',
          unreadMessages.length,
          'messages as read (viewing room)'
        )

        // Add to in-progress set
        unreadMessages.forEach(id => markingInProgressRef.current.add(id))

        markMessagesAsRead(unreadMessages).finally(() => {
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
    if (!currentRoom || !e2eeReady) return

    const setupRoom = async () => {
      setMessages([])
      setHasMoreMessages(true)

      // First, load room keys
      await loadRoomKeys()

      // Then load messages
      isInitialLoadRef.current = true
      await loadMessages(null, true)
    }

    setupRoom()
  }, [currentRoom, e2eeReady, loadRoomKeys])

  // Auto-scroll to bottom for new messages
  useLayoutEffect(() => {
    const currentCount = messages.length
    const previousCount = previousMessageCountRef.current

    // Initial load - scroll to bottom instantly
    if (isInitialLoadRef.current && currentCount > 0) {
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'instant' })
        isInitialLoadRef.current = false
        previousMessageCountRef.current = currentCount
        const inputArea = document.querySelector('.input-area textarea')
        inputArea?.focus()
      }, 200)
      return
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
      if (data.room.name === currentRoom) {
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

      // Update threads list for the room
      setThreads(prev => ({
        ...prev,
        [data.room.name]: [
          ...(prev[data.room.name] || []),
          {
            id: data.message_id,
            room: data.room.name
          }
        ]
      }))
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

  // Filter rooms based on search
  const filteredRooms = rooms.filter(room => {
    const displayName = (room.display_name || room.name).toLowerCase()
    return displayName.includes(roomSearch.toLowerCase())
  })

  const handleStartDM = async otherUserId => {
    try {
      const response = await createDM(otherUserId)
      const dmRoomName = response.data

      // Refresh rooms to include new DM
      if (roomListRef.current) {
        await roomListRef.current.refreshRooms()
      }

      // Switch to the DM
      handleRoomChangeMobile(dmRoomName)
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
      if (loadingMoreRef.current) return

      loadingMoreRef.current = true

      try {
        const response = await getMessages(
          currentRoomData.name,
          MESSAGES_CHUNK_SIZE,
          beforeMessageId
        )

        console.debug('🔓 Decrypting messages for room:', currentRoomData.name)
        const decryptedMessages = await cryptoService.decryptGroupMessages(
          response.data.messages
        )

        if (isInitial) {
          setMessages(decryptedMessages)
        } else {
          setMessages(prev => [...decryptedMessages, ...prev])
        }

        setLastReadMessageId(response.data.last_read_message_id)
        setHasMoreMessages(decryptedMessages.length === MESSAGES_CHUNK_SIZE)

        if (isInitial) {
          await markRoomAsRead(currentRoomData.name)
          if (roomListRef.current) {
            roomListRef.current.refreshRooms()
          }
        }
      } catch (err) {
        console.error('Failed to load messages:', err)

        if (err.response?.status === 401) {
          setToast({
            message:
              err.response?.data?.detail ||
              'Session expired. Please login again.',
            type: 'error'
          })
          localStorage.clear()
          window.location.reload()
          cryptoService.clearMessageCache()
        }
      }

      loadingMoreRef.current = false
    },
    [currentRoomData]
  )

  const loadMoreMessages = useCallback(
    async beforeMessageId => {
      // Synchronous check using ref to prevent race conditions
      if (loadingMoreRef.current) {
        return
      }

      // Set both ref (synchronous) and state (for UI)
      loadingMoreRef.current = true

      const container = messagesContainerRef.current
      if (!container) {
        console.error('TODO: Messages container not found')
        loadingMoreRef.current = false
        return
      }

      previousScrollHeightRef.current = container.scrollHeight

      try {
        const response = await getMessages(
          currentRoom,
          MESSAGES_CHUNK_SIZE,
          beforeMessageId
        )

        if (response.data.messages.length > 0) {
          console.debug('🔓 Decrypting messages for room:', currentRoom)
          const decryptedMessages = await cryptoService.decryptGroupMessages(
            response.data.messages
          )
          setMessages(prev => [...decryptedMessages, ...prev])
          setHasMoreMessages(decryptedMessages.length === MESSAGES_CHUNK_SIZE)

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
        setToast({
          message: err.response?.data?.detail || 'Failed to load more messages',
          type: 'error'
        })
      } finally {
        loadingMoreRef.current = false
      }
    },
    [currentRoom]
  )

  const handleScrollEvent = useCallback(() => {
    const container = messagesContainerRef.current
    if (!container) return

    // Use ref instead of state for synchronous check
    if (
      container.scrollTop < 50 &&
      !loadingMoreRef.current &&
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
      if (currentRoom && messages.length > 0 && document.hasFocus()) {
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
          markMessagesAsRead(unreadMessages).finally(() => {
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
    loadingMoreRef,
    hasMoreMessages,
    loadMoreMessages,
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

  const handleRoomChange = async room => {
    setCurrentRoomData(room)
    setCurrentRoom(room.name)
  }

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
      handleRoomChangeMobile(messageRoom)
    }
    const decryptedMessage = await cryptoService.decryptGroupMessage(message)
    setActiveThread(decryptedMessage)
  }

  const handleCloseThread = () => {
    setActiveThread(null)
  }

  const handleCallUser = targetUsername => {
    if (voiceCallRef.current) {
      voiceCallRef.current.startCall(targetUsername)
    }
  }

  // if (currentRoom && loading && messages.length === 0) {
  //   return (
  //     <div className='chat-container'>
  //       <div className='loading'>Loading messages...</div>
  //     </div>
  //   )
  // }

  const toggleShowRoomActions = () => {
    setShowRoomActions(!showRoomActions)
  }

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

        <div className='sidebar-header'>
          <div className='logo' onClick={() => window.location.reload()}>
            Spindley
          </div>
          <div className='sidebar-header-e2ee'>
            <MessageSquareLock size={16} /> Full End-to-End Encrypted
          </div>
        </div>
        <div className='user-info'>
          <div className='user-info-header'>
            <AvatarUpload
              currentAvatarUrl={userInfo.avatarUrl}
              username={username}
              onUpload={handleAvatarUpload}
              setToast={setToast}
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

        {/* Tabs */}
        <div className='sidebar-tabs'>
          <button
            className={`sidebar-tab ${sidebarTab === 'rooms' ? 'active' : ''}`}
            onClick={() => setSidebarTab('rooms')}
          >
            <Hash size={20} />
            Rooms
          </button>
          <button
            className={`sidebar-tab ${sidebarTab === 'users' ? 'active' : ''}`}
            onClick={() => setSidebarTab('users')}
          >
            <Users size={20} />
            Users
          </button>
        </div>

        {/* Tab Content */}
        {sidebarTab === 'rooms' ? (
          <div className='tab-content'>
            {/* Search bar for rooms */}
            <div className='search-bar'>
              <Search size={16} />
              <input
                type='text'
                placeholder='Search rooms...'
                value={roomSearch}
                onChange={e => setRoomSearch(e.target.value)}
              />
              {roomSearch && (
                <button
                  className='clear-search'
                  onClick={() => setRoomSearch('')}
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <RoomList
              ref={roomListRef}
              currentRoom={currentRoom}
              onRoomChange={handleRoomChangeMobile}
              userId={userId}
              onRoomsLoaded={setRooms}
              rooms={filteredRooms}
              users={allUsers}
              onThreadClick={handleOpenThread}
            />
          </div>
        ) : null}

        {sidebarTab === 'users' && (
          <div className='tab-content'>
            {/* Search bar for users */}
            <div className='search-bar'>
              <Search size={16} />
              <input
                type='text'
                placeholder='Search users...'
                value={userSearch}
                onChange={e => setUserSearch(e.target.value)}
              />
              {userSearch && (
                <button
                  className='clear-search'
                  onClick={() => setUserSearch('')}
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {/* <h4>
              <Users
                size={18}
                style={{
                  marginRight: '0.5rem',
                  marginLeft: '0.5rem',
                  verticalAlign: 'middle'
                }}
              />
              {onlineCount - 1}/{allUsers.length - 1} online
            </h4> */}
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
                      onClick={() => handleStartDM(user.id)}
                      title={
                        user.id !== userId ? `Message ${user.username}` : ''
                      }
                    >
                      <div className='user-icon-wrapper'>
                        <Avatar
                          avatarUrl={user.avatar_url}
                          username={user.username}
                          size='medium'
                        />
                        <span
                          className={`status-dot ${
                            user.is_online ? 'online' : 'offline'
                          }`}
                          title={user.is_online ? 'Online' : 'Offline'}
                        ></span>
                      </div>
                      <span
                        className={user.is_online ? '' : 'offline-username'}
                      >
                        {user.username}
                      </span>

                      {user.is_online ? (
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
                      ) : user.last_login ? (
                        <div className='user-last-seen'>
                          {`Last seen
                            ${Utils.formatTimestamp(user.last_login)} ago`}
                        </div>
                      ) : null}
                    </div>
                  )
                )}
            </div>
          </div>
        )}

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
          <button
            className='key-backup-button'
            onClick={() => setShowKeyBackup(true)}
            title='Backup encryption keys'
          >
            <Shield size={24} />
          </button>
          <Roadmap />
          <FAQ />
        </div>
      </div>

      <div className='chat-main'>
        {showKeyWarning && (
          <KeyWarning
            onBackupClick={handleBackupClick}
            onDismiss={handleDismissWarning}
          />
        )}
        {!currentRoom ? (
          <WelcomePage
            username={username}
            stats={activityStats}
            onRoomSelect={handleRoomChangeMobile}
            rooms={rooms}
          />
        ) : (
          <>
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
                      <Avatar
                        avatarUrl={currentRoomData.avatar_url}
                        username={
                          currentRoomData.display_name || currentRoomData.name
                        }
                        size='medium'
                      />
                      <span>{currentRoomData.display_name}</span>
                    </div>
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
                      {false ? (
                        <span className='message-count-container'>
                          <div className='message-count'>
                            {messages.length} message
                            {messages.length !== 1 ? 's' : ''}
                          </div>
                          {!hasMoreMessages && messages.length > 0 && (
                            <div className='message-count'>(all loaded)</div>
                          )}
                        </span>
                      ) : null}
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
                <button
                  className='room-sidebar-toggle-btn'
                  onClick={() => setRoomSidebarOpen(!roomSidebarOpen)}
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

            <ChatMessages
              messages={messages}
              loadingMoreRef={loadingMoreRef}
              chatInputRef={chatInputRef}
              hasMoreMessages={hasMoreMessages}
              currentRoomData={currentRoomData}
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

            {/* Input area with edit/reply preview */}
            <ChatInput
              ref={chatInputRef}
              currentRoom={currentRoom}
              currentRoomData={currentRoomData}
              socket={socket}
              userId={userId}
              username={username}
              userInfo={userInfo}
              allUsers={memoizedAllUsers}
              mediaTypes={mediaTypes}
              setToast={setToast}
              messagesEndRef={messagesEndRef}
              onMessageSent={handleMessageSent}
            />
          </>
        )}
      </div>
      {showRoomSettings && (
        <RoomSettings
          roomData={currentRoomData}
          allUsers={allUsers}
          setToast={setToast}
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
      {showKeyBackup && (
        <KeyBackup userId={userId} onClose={() => setShowKeyBackup(false)} />
      )}
      <E2EESetupModal
        isOpen={showE2EESetup}
        currentAttempt={e2eeSetupAttempt}
        maxAttempts={3}
      />
      {currentRoom && (
        <RoomSidebar
          isOpen={roomSidebarOpen}
          onClose={() => setRoomSidebarOpen(false)}
          messages={messages}
          hasMoreMessages={hasMoreMessages}
          onLoadMoreMessages={loadMessages}
          currentRoom={currentRoom}
          allUsers={allUsers}
        />
      )}
      {activeThread && (
        <ThreadView
          parentMessage={activeThread}
          currentRoom={currentRoom}
          currentRoomData={currentRoomData}
          userId={userId}
          username={username}
          userInfo={userInfo}
          allUsers={allUsers}
          mediaTypes={mediaTypes}
          setToast={setToast}
          socket={socket}
          onClose={handleCloseThread}
        />
      )}
    </div>
  )
}

export default Chat
