import React, {
  useState,
  useEffect,
  forwardRef,
  useImperativeHandle
} from 'react'
import { getRooms, getUsers, createRoom, createDM } from '../services/api'
import {
  MessageSquarePlus,
  Users,
  Component,
  Hash,
  User,
  X,
  Check,
  Plus
} from 'lucide-react'
import './RoomList.css'

const RoomList = forwardRef(({ currentRoom, onRoomChange, userId }, ref) => {
  const [rooms, setRooms] = useState([])
  const [users, setUsers] = useState([])
  const [showNewChat, setShowNewChat] = useState(false)
  const [showNewGroup, setShowNewGroup] = useState(false)
  const [selectedUsers, setSelectedUsers] = useState([])
  const [groupName, setGroupName] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadRooms()
    loadUsers()
  }, [])

  const loadRooms = async () => {
    try {
      const response = await getRooms()
      setRooms(response.data)
      setLoading(false)
    } catch (err) {
      console.error('Failed to load rooms:', err)
      setLoading(false)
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
        {rooms.map(room => (
          <div
            key={room.id}
            className={`room-item ${currentRoom === room.name ? 'active' : ''}`}
            onClick={() => onRoomChange(room.name, room.display_name)}
          >
            <div className='room-info'>
              <span className='room-icon'>
                {room.room_type === 'dm' ? (
                  <User size={18} style={{ verticalAlign: 'middle' }} />
                ) : (
                  <Component size={18} style={{ verticalAlign: 'middle' }} />
                )}
              </span>
              <span className='room-name'>{room.display_name}</span>
            </div>
            {room.unread_count > 0 && (
              <span className='unread-badge'>{room.unread_count}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
})

export default RoomList
