import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useCallback
} from 'react'

import {
  getRooms,
  createRoom,
  getAllUsersStatus,
  getRoomThreads
} from '../services/api'
import {
  AudioLines,
  BellOff,
  Check,
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  MessageSquare,
  PlusSquare,
  Trash2,
  Video,
  X
} from 'lucide-react'
import './RoomList.css'
import Avatar from './Avatar'
import cryptoService from '../services/crypto'
import Utils from './Utils'

const RoomList = forwardRef(
  (
    {
      currentRoom,
      onRoomChange,
      userId,
      onRoomsLoaded,
      rooms: externalRooms,
      users,
      onThreadClick
    },
    ref
  ) => {
    const [rooms, setRooms] = useState([])
    // const [users, setUsers] = useState([])
    const [showNewGroup, setShowNewGroup] = useState(false)
    const [selectedUsers, setSelectedUsers] = useState([])
    const [groupName, setGroupName] = useState('')
    const [loading, setLoading] = useState(true)
    const [decryptedPreviews, setDecryptedPreviews] = useState({})
    const [decryptedThreadPreviews, setDecryptedThreadPreviews] = useState({})
    const [roomThreads, setRoomThreads] = useState({})
    const [expandedThreads, setExpandedThreads] = useState({})

    const isLoadingRef = useRef(false)
    const roomsContainerRef = useRef(null)

    useEffect(() => {
      loadRooms()
    }, [])

    const decryptMessagePreview = async message => {
      try {
        // await cryptoService.ensureDB()
        let decryptedMessage = await cryptoService.decryptGroupMessage(message)
        return decryptedMessage.content
      } catch (error) {
        console.error('Failed to decrypt preview:', error)
        return '[Encrypted]'
      }
    }

    const decryptAllPreviews = useCallback(async () => {
      const decrypted = {}
      const decryptedThreadPreviews = {}

      await Promise.all(
        rooms.map(async room => {
          if (room.last_message.type === 'text') {
            try {
              decrypted[room.name] = await decryptMessagePreview(
                room.last_message
              )
            } catch (error) {
              console.error(
                `Failed to decrypt preview for ${room.name}:`,
                error
              )
              decrypted[room.name] = '[Encrypted]'
            }
          } else {
            decrypted[room.name] = room.last_message?.content || 'NOTHING'
          }

          await Promise.all(
            (roomThreads[room.name] || []).map(async thread => {
              const roomName = thread.room.name
              if (thread.message_type === 'text' && thread.content) {
                try {
                  decryptedThreadPreviews[thread.id] =
                    await decryptMessagePreview(thread)
                } catch (error) {
                  console.error(
                    `Failed to decrypt thread preview for ${roomName} and thread ${thread.id}:`,
                    error
                  )
                  decryptedThreadPreviews[thread.id] = '[Encrypted]'
                }
              } else {
                decryptedThreadPreviews[thread.id] = 'NOTHING'
              }
            })
          )
        })
      )
      setDecryptedPreviews(decrypted)
      setDecryptedThreadPreviews(decryptedThreadPreviews)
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

        setRooms(roomsList)
        setLoading(false)

        if (onRoomsLoaded) {
          onRoomsLoaded(roomsList)
        }

        // Load threads for all rooms
        console.log(`🧵 Loading threads for all rooms...`)

        roomsList.forEach(room => {
          loadThreadsForRoom(room.name)
        })

        // Decrypt message previews
        await decryptAllPreviews()
      } catch (err) {
        console.error('Failed to load rooms:', err)
        setLoading(false)
      } finally {
        isLoadingRef.current = false
      }
    }

    const updateRoomPreview = (
      roomName,
      preview,
      timestamp,
      status,
      sender
    ) => {
      setRooms(prev => {
        const updated = prev.map(room =>
          room.name === roomName
            ? {
                ...room,
                last_message: {
                  preview: preview,
                  timestamp: timestamp,
                  sender: sender,
                  status: status
                }
              }
            : room
        )

        if (onRoomsLoaded) {
          onRoomsLoaded(updated)
        }

        return updated
      })
    }

    const updateUnreadCount = (roomName, count) => {
      setRooms(prev => {
        const updated = prev.map(room =>
          room.name === roomName ? { ...room, unread_count: count } : room
        )

        if (onRoomsLoaded) {
          onRoomsLoaded(updated)
        }

        return updated
      })
    }

    const displayRooms = externalRooms || rooms

    // Expose loadRooms AND rooms data to parent
    useImperativeHandle(ref, () => ({
      updateRoomPreview,
      updateUnreadCount,
      loadRooms,
      getRooms: () => rooms,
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

    if (loading) {
      return <div className='room-list-loading'>Loading chats...</div>
    }

    const sortedRooms = [...displayRooms].sort((a, b) => {
      const aTime = a.last_message_timestamp
        ? new Date(a.last_message_timestamp)
        : new Date(0)
      const bTime = b.last_message_timestamp
        ? new Date(b.last_message_timestamp)
        : new Date(0)
      return bTime - aTime
    })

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
              sortedRooms.map(room => {
                const threads = roomThreads[room.name] || []
                const hasThreads = threads.length > 0
                const isExpanded = expandedThreads[room.name]

                return (
                  <div key={room.id} className='room-container'>
                    <div
                      className={`room-item ${
                        currentRoom === room.name ? 'active' : ''
                      } ${room.notifications_muted ? 'muted' : ''}`}
                      onClick={() => onRoomChange(room)}
                    >
                      <div className='room-icon-wrapper'>
                        <div className='room-avatar'>
                          <Avatar
                            avatarUrl={room.avatar_url}
                            username={room.display_name || room.name}
                            size='medium'
                          />
                        </div>
                        {room.has_online_members && (
                          <div
                            className='online-indicator'
                            title='Members online'
                          ></div>
                        )}
                      </div>

                      <div className='room-content'>
                        <div className='room-header'>
                          <span className='room-name'>{room.display_name}</span>
                          {room.last_message.time && (
                            <span className='room-timestamp'>
                              {Utils.formatTimestamp(room.last_message.time)}
                            </span>
                          )}
                        </div>

                        <div className='room-preview'>
                          {room.last_message.content ? (
                            <span className='preview-text'>
                              {room.last_message.type === 'deleted'
                                ? 'Deleted message'
                                : room.room_type === 'group'
                                ? `${
                                    room.last_message.sender_id === userId
                                      ? 'You'
                                      : room.last_message.sender_username
                                  }: ${
                                    decryptedPreviews[room.name] ||
                                    room.last_message?.preview ||
                                    ''
                                  }`
                                : decryptedPreviews[room.name] ||
                                  room.last_message?.preview ||
                                  ''}
                              {room.last_message.type === 'deleted' ? (
                                <Trash2 size={18} />
                              ) : room.last_message.type === 'voice_memo' ? (
                                <AudioLines size={18} />
                              ) : room.last_message.type === 'image' ? (
                                <ImageIcon size={18} />
                              ) : room.last_message.type === 'video' ? (
                                <Video size={18} />
                              ) : null}
                            </span>
                          ) : (
                            <span className='preview-text empty'>
                              No messages yet
                            </span>
                          )}
                          {room.notifications_muted ? (
                            <BellOff
                              size={16}
                              className='mute-indicator'
                              style={{ verticalAlign: 'middle' }}
                            />
                          ) : room.unread_count > 0 ? (
                            <span className='unread-badge'>
                              {room.unread_count}
                            </span>
                          ) : (
                            room.last_message.sender_id === userId &&
                            Utils.getMessageReceiptIcon(room.last_message)
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Threads Section */}
                    {hasThreads && (
                      <div className='threads-section'>
                        <div
                          className='threads-header'
                          onClick={e => {
                            e.stopPropagation()
                            toggleThreadsExpanded(room.name)
                          }}
                        >
                          {isExpanded ? (
                            <ChevronDown size={16} />
                          ) : (
                            <ChevronRight size={16} />
                          )}
                          <MessageSquare size={14} />
                          <span className='threads-label'>
                            {threads.length}{' '}
                            {threads.length === 1 ? 'thread' : 'threads'}
                          </span>
                        </div>

                        {isExpanded && (
                          <div className='threads-list'>
                            {threads.map(thread => (
                              <div
                                key={thread.id}
                                className='thread-item'
                                onClick={e => handleThreadClick(e, thread)}
                              >
                                <MessageSquare size={12} />
                                <div className='thread-content'>
                                  <div className='thread-preview'>
                                    {decryptedThreadPreviews[
                                      thread.id
                                    ].substring(0, 50) || 'Thread'}
                                    {decryptedThreadPreviews[thread.id].length >
                                      50 && '...'}
                                  </div>
                                  <div className='thread-meta'>
                                    <span className='thread-replies'>
                                      {thread.thread_reply_count || 0}{' '}
                                      {thread.thread_reply_count === 1
                                        ? 'reply'
                                        : 'replies'}
                                    </span>
                                    {thread.thread_last_reply_at && (
                                      <span className='thread-time'>
                                        {Utils.formatTimestamp(
                                          thread.thread_last_reply_at
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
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
                      <Check size={20} className='checkmark' />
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
