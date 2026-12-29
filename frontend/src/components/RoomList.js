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
import { Check, Hash, MessageCircle, X } from 'lucide-react'
import './RoomList.css'
import Avatar from './Avatar'
import cryptoService from '../services/crypto'
import Utils from './Utils'
import RoomItem from './RoomItem'

const SECTIONS = [
  { title: 'Direct chats', Icon: MessageCircle, holds: room => room.room_type === 'dm' },
  { title: 'Group rooms', Icon: Hash, holds: room => room.room_type !== 'dm' }
]

const RoomList = forwardRef(
  (
    {
      currentRoom,
      onRoomChange,
      userId,
      onRoomsLoaded,
      roomChanges,
      searching,
      rooms,
      users,
      onThreadClick
    },
    ref
  ) => {
    const groupDialog = useRef(null)
    const [creating, setCreating] = useState(false)
    const [groupError, setGroupError] = useState('')
    const [selectedUsers, setSelectedUsers] = useState([])
    const [groupName, setGroupName] = useState('')
    const [existingRoom, setExistingRoom] = useState(null) // Has the same members as the new one
    const [decryptedThreadPreviews, setDecryptedThreadPreviews] = useState({})
    const [roomThreads, setRoomThreads] = useState({})
    const [expandedThreads, setExpandedThreads] = useState({})

    const isLoadingRef = useRef(false)
    const reloadRef = useRef(false)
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
      if (isLoadingRef.current) {
        // Something changed while loading, so the answer may be out of date
        reloadRef.current = true
        return
      }

      try {
        isLoadingRef.current = true
        const changes = roomChanges.current
        const response = await getRooms()
        if (roomChanges.current !== changes) {
          reloadRef.current = true
          return
        }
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
        if (reloadRef.current) {
          reloadRef.current = false
          loadRooms()
        }
      }
    }

    // Expose refresh function to parent
    useImperativeHandle(ref, () => ({
      refreshRooms: loadRooms,
      openCreateRoom: () => {
        setGroupError('')
        setExistingRoom(null)
        groupDialog.current.showModal()
        groupDialog.current.querySelector('input').focus()
      }
    }))

    const openRoom = room => {
      onRoomChange(room)
      groupDialog.current?.close()
      setGroupName('')
      setSelectedUsers([])
    }

    const handleCreateGroup = async (createAnyway = false) => {
      if (creating || !groupName.trim() || !selectedUsers.length) return
      setCreating(true)
      setGroupError('')
      try {
        if (!createAnyway) {
          // Not the rooms prop, which holds search results only
          const { data } = await getRooms()
          const [match] = data.rooms
            .filter(({ members }) => members.length === selectedUsers.length + 1 &&
              selectedUsers.every(id => members.some(member => member.id === id)))
            .sort((a, b) => new Date(b.last_message?.time ?? 0) - new Date(a.last_message?.time ?? 0))
          setExistingRoom(match)
          if (match) return
        }
        const response = await createRoom(groupName.trim(), 'group', selectedUsers)
        await loadRooms()
        openRoom(response.data)
      } catch (err) {
        console.error('Failed to create group:', err)
        const detail = err.response?.data?.detail
        setGroupError(typeof detail === 'string' ? detail : 'Could not create the room. Please try again.')
      } finally {
        setCreating(false)
      }
    }

    const toggleUserSelection = userId => {
      setExistingRoom(null)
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

    const sortedUsers = [...users]
      .filter(user => user.id !== userId)
      .sort((a, b) => {
        // sort by online status then username
        return b.is_online - a.is_online || a.display_name.localeCompare(b.display_name)
      })

    return (
      <>
        <div className='room-list'>
          <div className='rooms' ref={roomsContainerRef}>
            {sortedRooms.length === 0 ? (
              <div className='no-rooms'>
                <p>{searching ? 'No matching rooms' : 'No chats yet'}</p>
                <p className='no-rooms-hint'>{searching ? 'Try another search.' : 'Create a room above or message someone in People.'}</p>
              </div>
            ) : (
              SECTIONS.map(({ title, Icon, holds }) => sortedRooms.some(holds) && (
                <section key={title} aria-label={title}>
                  <h3 className='room-section-title'><Icon size={15} aria-hidden /> {title}</h3>
                  {sortedRooms.filter(holds).map(room => (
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
                  ))}
                </section>
              ))
            )}
          </div>
        </div>

        <dialog ref={groupDialog} className='room-dialog' aria-labelledby='room-dialog-title'
          onCancel={event => { if (creating) event.preventDefault() }}>
          <form className='new-group-modal' onSubmit={event => {
            event.preventDefault()
            handleCreateGroup()
          }}>
              <div className='new-group-header'>
                <h2 id='room-dialog-title'>Create a room</h2>
                <button
                  type='button' disabled={creating} onClick={() => groupDialog.current.close()}
                  className='close-panel-btn' aria-label='Close'
                >
                  <X size={24} />
                </button>
              </div>
              <input
                type='text'
                placeholder='Group name' aria-label='Group name' required
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
                className='group-name-input'
              />
              <strong>Members ({selectedUsers.length} selected)</strong>
              <div className='user-list'>
                {!sortedUsers.length && <p>Another person needs to join before you can create a room.</p>}
                {sortedUsers.map(user => (
                  <button type='button' aria-pressed={selectedUsers.includes(user.id)}
                    key={user.id}
                    className={`user-item-selectable ${
                      selectedUsers.includes(user.id) ? 'selected' : ''
                    }`}
                    onClick={() => toggleUserSelection(user.id)}
                  >
                    <div className='user-avatar-wrapper'>
                      <Avatar username={user.username} avatarUrl={user.avatar_url} size='medium' />
                      {user.is_online && (
                        <div
                          className='online-indicator'
                          title='User is online'
                        ></div>
                      )}
                    </div>
                    <span className='member-option-name'>{user.display_name}</span>
                    {selectedUsers.includes(user.id) && (
                      <Check size={20} className='included-checkmark' />
                    )}
                  </button>
                ))}
              </div>
              {groupError && <div role='alert'>{groupError}</div>}
              {existingRoom ? (
                <>
                  <div role='status'>
                    {existingRoom.room_type === 'dm' ? 'You already have a direct chat with ' : 'You already have a room with the same members: '}
                    <strong>{existingRoom.display_name}</strong>. Use it instead?
                  </div>
                  <div className='group-actions'>
                    <button type='button' autoFocus disabled={creating} className='create-btn'
                      onClick={() => openRoom(existingRoom)}>
                      Use existing
                    </button>
                    <button type='button' disabled={creating} className='cancel-btn'
                      onClick={() => handleCreateGroup(true)}>
                      {creating ? 'Creating...' : 'Create new room'}
                    </button>
                  </div>
                </>
              ) : (
              <div className='group-actions'>
                <button type='submit' disabled={creating || !groupName.trim() || !selectedUsers.length} className='create-btn'>
                  {creating ? 'Creating...' : 'Create room'}
                </button>
                <button
                  type='button' disabled={creating} onClick={() => groupDialog.current.close()}
                  className='cancel-btn'
                >
                  Cancel
                </button>
              </div>
              )}
          </form>
        </dialog>
      </>
    )
  }
)

export default RoomList
