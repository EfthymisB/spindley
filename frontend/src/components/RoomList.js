import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useCallback,
  useMemo
} from 'react'

import {
  getRooms,
  createRoom,
  getAllUsersStatus,
  getRoomThreads
} from '../services/api'
import { Check, PlusSquare, X } from 'lucide-react'
import './RoomList.css'
import Avatar from './Avatar'
import cryptoService from '../services/crypto'
import Utils from './Utils'
import RoomItem from './RoomItem'

const RoomList = forwardRef(
  (
    {
      currentRoom,
      onRoomChange,
      userId,
      onRoomsLoaded,
      rooms,
      users,
      onThreadClick
    },
    ref
  ) => {
    const [showNewGroup, setShowNewGroup] = useState(false)
    const [selectedUsers, setSelectedUsers] = useState([])
    const [groupName, setGroupName] = useState('')
    const [decryptedThreadPreviews, setDecryptedThreadPreviews] = useState({})
    const [roomThreads, setRoomThreads] = useState({})
    const [expandedThreads, setExpandedThreads] = useState({})

    const isLoadingRef = useRef(false)
    const roomsContainerRef = useRef(null)

    useEffect(() => {
      loadRooms()
    }, [])

    // Decrypt thread previews only
    useEffect(() => {
      const decryptThreadPreviews = async () => {
        const decrypted = {}
        console.log('🧵 Decrypting thread previews...')

        await Promise.all(
          rooms.flatMap(room =>
            (roomThreads[room.name] || []).map(async thread => {
              if (thread.message_type === 'text' && thread.content) {
                try {
                  const decryptedMessage =
                    await cryptoService.decryptGroupMessage(thread)
                  decrypted[thread.id] = decryptedMessage.content
                } catch (error) {
                  console.error(
                    `Failed to decrypt thread preview for thread ${thread.id}:`,
                    error
                  )
                  decrypted[thread.id] = '[Encrypted]'
                }
              } else {
                decrypted[thread.id] = 'NOTHING'
              }
            })
          )
        )

        setDecryptedThreadPreviews(decrypted)
      }

      decryptThreadPreviews()
    }, [rooms, roomThreads])

    const loadThreadsForRoom = async roomName => {
      try {
        const response = await getRoomThreads(roomName)
        setRoomThreads(prev => ({
          ...prev,
          [roomName]: response.data.threads || []
        }))
      } catch (err) {
        console.error(`Failed to load threads for ${roomName}:`, err)
        setRoomThreads(prev => ({
          ...prev,
          [roomName]: []
        }))
      }
    }

    const loadRooms = async () => {
      if (isLoadingRef.current) return

      try {
        isLoadingRef.current = true
        const response = await getRooms()
        const roomsList = response.data.rooms

        // Notify parent to update its state
        if (onRoomsLoaded) {
          onRoomsLoaded(roomsList)
        }

        // Load threads for all rooms
        console.log(`🧵 Loading threads for all rooms...`)

        roomsList.forEach(room => {
          loadThreadsForRoom(room.name)
        })
      } catch (err) {
        console.error('Failed to load rooms:', err)
      } finally {
        isLoadingRef.current = false
      }
    }

    // Expose refresh function to parent
    useImperativeHandle(ref, () => ({
      refreshRooms: loadRooms
    }))

    const handleCreateGroup = async () => {
      if (!groupName.trim() || selectedUsers.length === 0) {
        alert('Please enter a group name and select at least one member')
        return
      }

      try {
        const response = await createRoom(groupName, 'group', selectedUsers)
        await loadRooms()
        onRoomChange(response.data)
        setShowNewGroup(false)
        setGroupName('')
        setSelectedUsers([])
      } catch (err) {
        console.error('Failed to create group:', err)
        alert(err.response?.data?.detail || 'Failed to create group')
      }
    }

    const toggleUserSelection = userId => {
      setSelectedUsers(prev =>
        prev.includes(userId)
          ? prev.filter(id => id !== userId)
          : [...prev, userId]
      )
    }

    const toggleThreadsExpanded = roomName => {
      setExpandedThreads(prev => ({
        ...prev,
        [roomName]: !prev[roomName]
      }))
    }

    const handleThreadClick = (e, thread) => {
      e.stopPropagation() // Prevent room selection
      if (onThreadClick) {
        onThreadClick(thread)
      }
    }

    // Memoize sorted rooms - only resort when rooms array changes
    const sortedRooms = useMemo(() => {
      return [...rooms].sort((a, b) => {
        const aTime = a.last_message?.time
          ? new Date(a.last_message.time)
          : new Date(0)
        const bTime = b.last_message?.time
          ? new Date(b.last_message.time)
          : new Date(0)
        return bTime - aTime
      })
    }, [rooms])

    if (isLoadingRef.current) {
      return <div className='room-list-loading'>Loading chats...</div>
    }

    const sortedUsers = [...users]
      .filter(user => user.id !== userId)
      .sort((a, b) => {
        // sort by online status then username
        return b.is_online - a.is_online || a.username.localeCompare(b.username)
      })

    return (
      <>
        <div className='room-list' ref={roomsContainerRef}>
          <div className='room-list-header'>
            <h3>Chats</h3>
            <div className='room-actions'>
              <button
                className='new-group-btn'
                onClick={() => setShowNewGroup(!showNewGroup)}
                title='Create a Room'
              >
                <PlusSquare size={24} />
              </button>
            </div>
          </div>

          <div className='rooms' ref={roomsContainerRef}>
            {sortedRooms.length === 0 ? (
              <div className='no-rooms'>
                <p>No chats yet</p>
                <p className='no-rooms-hint'>
                  Start a conversation using the buttons above
                </p>
              </div>
            ) : (
              sortedRooms.map(room => (
                <RoomItem
                  key={room.id}
                  room={room}
                  currentRoom={currentRoom}
                  userId={userId}
                  onRoomChange={onRoomChange}
                  threads={roomThreads[room.name] || []}
                  isExpanded={expandedThreads[room.name]}
                  onToggleThreads={toggleThreadsExpanded}
                  onThreadClick={handleThreadClick}
                  decryptedThreadPreviews={decryptedThreadPreviews}
                />
              ))
            )}
          </div>
        </div>

        {showNewGroup && (
          <div
            className='new-group-overlay'
            onClick={() => setShowNewGroup(false)}
          >
            <div className='new-group-modal' onClick={e => e.stopPropagation()}>
              <div className='new-group-header'>
                <h2>New Group Chat</h2>
                <button
                  onClick={() => setShowNewGroup(false)}
                  className='close-panel-btn'
                >
                  <X size={24} />
                </button>
              </div>
              <input
                type='text'
                placeholder='Group name'
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
                className='group-name-input'
              />
              <div className='user-list'>
                {sortedUsers.map(user => (
                  <div
                    key={user.id}
                    className={`user-item-selectable ${
                      selectedUsers.includes(user.id) ? 'selected' : ''
                    }`}
                    onClick={() => toggleUserSelection(user.id)}
                  >
                    <div className='user-avatar-wrapper'>
                      <Avatar avatarUrl={user.avatar_url} size='medium' />
                      {user.is_online && (
                        <div
                          className='online-indicator'
                          title='User is online'
                        ></div>
                      )}
                    </div>
                    <div>{user.username}</div>
                    {selectedUsers.includes(user.id) && (
                      <Check size={20} className='included-checkmark' />
                    )}
                  </div>
                ))}
              </div>
              <div className='group-actions'>
                <button onClick={handleCreateGroup} className='create-btn'>
                  Create Group
                </button>
                <button
                  onClick={() => setShowNewGroup(false)}
                  className='cancel-btn'
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    )
  }
)

export default RoomList
