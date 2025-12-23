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
  Check,
  Component,
  Image,
  MessageSquarePlus,
  Plus,
  User,
  Users,
  Video,
  X
} from 'lucide-react'
import './RoomList.css'
import { formatTimestamp } from './Utils'

const RoomList = forwardRef(({ currentRoom, onRoomChange, userId }, ref) => {
  const [rooms, setRooms] = useState([])
  const [users, setUsers] = useState([])
  const [showNewChat, setShowNewChat] = useState(false)
  const [showNewGroup, setShowNewGroup] = useState(false)
  const [selectedUsers, setSelectedUsers] = useState([])
  const [groupName, setGroupName] = useState('')
  const [loading, setLoading] = useState(true)

  const isLoadingRef = useRef(false)

  useEffect(() => {
    loadRooms()
    loadUsers()
  }, [])

  const loadRooms = async () => {
    if (isLoadingRef.current) return

    try {
      isLoadingRef.current = true
      const response = await getRooms()
      setRooms(response.data)
      setLoading(false)
    } catch (err) {
      console.error('Failed to load rooms:', err)
      setLoading(false)
    } finally {
      isLoadingRef.current = false
    }
  }

  // Expose loadRooms to parent component
  useImperativeHandle(ref, () => ({
    loadRooms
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
      onRoomChange(response.data.name, response.data.display_name)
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
      onRoomChange(response.data.name, response.data.name)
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
    <div className='room-list'>
      <div className='room-list-header'>
        <h3>Chats</h3>
        <div className='room-actions'>
          <button
            className='new-chat-btn'
            onClick={() => setShowNewChat(!showNewChat)}
            title='New Direct Message'
          >
            <MessageSquarePlus size={24} style={{ verticalAlign: 'middle' }} />
          </button>
          <button
            className='new-group-btn'
            onClick={() => setShowNewGroup(!showNewGroup)}
            title='New Group'
          >
            <Users size={24} />
          </button>
        </div>
      </div>

      {showNewChat && (
        <div className='new-chat-panel'>
          <div className='panel-header'>
            <h4>New Direct Message</h4>
            <button
              onClick={() => setShowNewChat(false)}
              className='close-panel-btn'
            >
              <X size={16} />
            </button>
          </div>

          <div className='user-list'>
            {users.map(user => (
              <div
                key={user.id}
                className='user-item-selectable'
                onClick={() => handleCreateDM(user.id)}
              >
                <User size={20} />
                {user.username}
              </div>
            ))}
          </div>
          <button onClick={() => setShowNewChat(false)} className='cancel-btn'>
            Cancel
          </button>
        </div>
      )}

      {showNewGroup && (
        <div className='new-group-panel'>
          <h4>New Group Chat</h4>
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
                <span className='user-avatar'>
                  {user.username[0].toUpperCase()}
                </span>
                {user.username}
                {selectedUsers.includes(user.id) && (
                  <span className='checkmark'>
                    <Check
                      size={16}
                      className='checkmark'
                      style={{ verticalAlign: 'middle' }}
                    />
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className='group-actions'>
            <button onClick={handleCreateGroup} className='create-btn'>
              <Plus size={16} /> Create Group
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

      <div className='rooms'>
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
              }`}
              onClick={() => onRoomChange(room.name, room.display_name)}
            >
              <div>
                {room.room_type === 'dm' ? (
                  <User size={18} style={{ verticalAlign: 'middle' }} />
                ) : (
                  <Component size={18} style={{ verticalAlign: 'middle' }} />
                )}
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
                      {room.last_message_preview}
                      {room.last_message_type === 'voice_memo' ? (
                        <AudioLines
                          size={18}
                          style={{
                            verticalAlign: 'middle',
                            paddingLeft: '0.5rem'
                          }}
                        />
                      ) : room.last_message_type === 'image' ? (
                        <Image
                          size={18}
                          style={{
                            verticalAlign: 'middle',
                            paddingLeft: '0.5rem'
                          }}
                        />
                      ) : room.last_message_type === 'video' ? (
                        <Video
                          size={18}
                          style={{
                            verticalAlign: 'middle',
                            paddingLeft: '0.5rem'
                          }}
                        />
                      ) : null}
                    </span>
                  ) : (
                    <span className='preview-text empty'>No messages yet</span>
                  )}

                  {room.unread_count > 0 && (
                    <span className='unread-badge'>{room.unread_count}</span>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
})

export default RoomList
