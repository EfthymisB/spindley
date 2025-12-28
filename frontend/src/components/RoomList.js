import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import { getRooms, getUsers, createRoom, createDM } from '../services/api'
import {
  AudioLines,
  BellOff,
  Check,
  Image as ImageIcon,
  ImagePlus,
  Plus,
  Trash2,
  User,
  Users,
  Video,
  X
} from 'lucide-react'
import './RoomList.css'
import Avatar from './Avatar'
import { formatTimestamp } from './Utils'

const RoomList = forwardRef(
  ({ currentRoom, onRoomChange, username, onRoomsLoaded }, ref) => {
    const [rooms, setRooms] = useState([])
    const [users, setUsers] = useState([])
    const [showNewChat, setShowNewChat] = useState(false)
    const [showNewGroup, setShowNewGroup] = useState(false)
    const [selectedUsers, setSelectedUsers] = useState([])
    const [groupName, setGroupName] = useState('')
    const [loading, setLoading] = useState(true)

    const isLoadingRef = useRef(false)
    const roomsContainerRef = useRef(null)
    const roomListContainerRef = useRef(null)

    useEffect(() => {
      loadRooms()
      loadUsers()
    }, [])

    useEffect(() => {
      const container = roomsContainerRef.current
      const parent = roomListContainerRef.current
      if (!container || !parent) return

      const handleScroll = () => {
        const { scrollTop, scrollHeight, clientHeight } = container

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
      // Re-check when rooms change
      handleScroll()

      return () => container.removeEventListener('scroll', handleScroll)
    }, [rooms])

    const loadRooms = async () => {
      if (isLoadingRef.current) return

      try {
        isLoadingRef.current = true
        const response = await getRooms()
        setRooms(response.data.rooms)
        setLoading(false)
        if (onRoomsLoaded) {
          onRoomsLoaded(response.data.rooms)
        }
      } catch (err) {
        console.error('Failed to load rooms:', err)
        setLoading(false)
      } finally {
        isLoadingRef.current = false
      }
    }

    // Expose loadRooms AND rooms data to parent
    useImperativeHandle(ref, () => ({
      loadRooms,
      getRooms: () => rooms,
      refreshRooms: loadRooms
    }))

    const loadUsers = async () => {
      try {
        const response = await getUsers()
        setUsers(response.data)
      } catch (err) {
        console.error('Failed to load users:', err)
      }
    }

    const handleCreateDM = async targetUserId => {
      try {
        const response = await createDM(targetUserId)
        await loadRooms()
        onRoomChange(
          response.data.name,
          response.data.display_name,
          response.data.member_count,
          response.data.room_type
        )
        setShowNewChat(false)
      } catch (err) {
        console.error('Failed to create DM:', err)
        alert('Failed to create direct message')
      }
    }

    const handleCreateGroup = async () => {
      if (!groupName.trim() || selectedUsers.length === 0) {
        alert('Please enter a group name and select at least one member')
        return
      }

      try {
        const response = await createRoom(groupName, 'group', selectedUsers)
        await loadRooms()
        onRoomChange(
          response.data.name,
          response.data.name,
          response.data.member_count,
          response.data.member_type
        )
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

    if (loading) {
      return <div className='room-list-loading'>Loading chats...</div>
    }

    return (
      <div className='room-list' ref={roomsContainerRef}>
        <div className='room-list-header'>
          <h3>Chats</h3>
          <div className='room-actions'>
            <button
              className='new-group-btn'
              onClick={() => setShowNewGroup(!showNewGroup)}
              title='New Group'
            >
              <Users size={24} />
            </button>
          </div>
        </div>

        {showNewGroup && (
          <div className='new-group-panel'>
            <div className='panel-header'>
              <h4>New Group Chat</h4>
              <button
                onClick={() => setShowNewGroup(false)}
                className='close-panel-btn'
              >
                <X size={16} />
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
              {users.map(user => (
                <div
                  key={user.id}
                  className={`user-item-selectable ${
                    selectedUsers.includes(user.id) ? 'selected' : ''
                  }`}
                  onClick={() => toggleUserSelection(user.id)}
                >
                  <User size={20} />
                  {user.username}
                  {selectedUsers.includes(user.id) && (
                    <Check size={16} className='checkmark' />
                  )}
                </div>
              ))}
            </div>
            <div className='group-actions'>
              <button onClick={handleCreateGroup} className='create-btn'>
                <Plus size={16} />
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
        )}

        <div className='rooms' ref={roomsContainerRef}>
          {rooms.length === 0 ? (
            <div className='no-rooms'>
              <p>No chats yet</p>
              <p className='no-rooms-hint'>
                Start a conversation using the buttons above
              </p>
            </div>
          ) : (
            rooms.map(room => (
              <div
                key={room.id}
                className={`room-item ${
                  currentRoom === room.name ? 'active' : ''
                } ${room.notifications_muted ? 'muted' : ''}`}
                onClick={() =>
                  onRoomChange(
                    // room.name,
                    // room.display_name,
                    // room.member_count,
                    // room.room_type
                    room
                  )
                }
              >
                <div className='room-icon-wrapper'>
                  <div className='room-avatar'>
                    <Avatar
                      avatarUrl={room.avatar_url}
                      username={room.display_name || room.name}
                      size='medium'
                    />
                  </div>
                </div>

                <div className='room-content'>
                  <div className='room-header'>
                    <span className='room-name'>{room.display_name}</span>
                    {room.last_message_time && (
                      <span className='room-timestamp'>
                        {formatTimestamp(room.last_message_time)}
                      </span>
                    )}
                  </div>

                  <div className='room-preview'>
                    {room.last_message_preview ? (
                      <span className='preview-text'>
                        {room.last_message_type === 'deleted'
                          ? 'Deleted message'
                          : room.room_type === 'group'
                          ? `${
                              room.last_message_sender === username
                                ? 'You'
                                : room.last_message_sender
                            }: ${room.last_message_preview}`
                          : room.last_message_preview}
                        {room.last_message_type === 'deleted' ? (
                          <Trash2 size={18} />
                        ) : room.last_message_type === 'voice_memo' ? (
                          <AudioLines size={18} />
                        ) : room.last_message_type === 'image' ? (
                          <ImageIcon size={18} />
                        ) : room.last_message_type === 'video' ? (
                          <Video size={18} />
                        ) : null}
                      </span>
                    ) : (
                      <span className='preview-text empty'>
                        No messages yet
                      </span>
                    )}

                    {room.mention_count > 0 ? (
                      <span className='mention-badge'>
                        @{room.mention_count}
                      </span>
                    ) : room.unread_count > 0 && !room.notifications_muted ? (
                      <span className='unread-badge'>{room.unread_count}</span>
                    ) : room.notifications_muted ? (
                      <BellOff
                        size={20}
                        className='mute-indicator'
                        style={{ verticalAlign: 'middle' }}
                      />
                    ) : null}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    )
  }
)

export default RoomList
