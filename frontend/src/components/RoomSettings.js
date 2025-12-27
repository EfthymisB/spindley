import React, { useState, useEffect } from 'react'
import { X, UserPlus, UserMinus, Crown } from 'lucide-react'
import {
  getRoomMembers,
  addUserToRoom,
  removeUserFromRoom
} from '../services/api'
import Avatar from './Avatar'
import './RoomSettings.css'

function RoomSettings ({ roomName, roomType, allUsers, onClose }) {
  const [members, setMembers] = useState([])
  const [isOwner, setIsOwner] = useState(false)
  const [loading, setLoading] = useState(true)
  const [addingUser, setAddingUser] = useState(false)
  const [selectedUser, setSelectedUser] = useState('')

  useEffect(() => {
    loadMembers()
  }, [roomName])

  const loadMembers = async () => {
    try {
      setLoading(true)
      const response = await getRoomMembers(roomName)
      setMembers(response.data.members)
      setIsOwner(response.data.is_owner)
    } catch (err) {
      console.error('Failed to load members:', err)
      alert('Failed to load room members')
    } finally {
      setLoading(false)
    }
  }

  const handleAddUser = async () => {
    if (!selectedUser) return

    try {
      await addUserToRoom(roomName, selectedUser)
      setAddingUser(false)
      setSelectedUser('')
      loadMembers()
    } catch (err) {
      console.error('Failed to add user:', err)
      alert(err.response?.data?.detail || 'Failed to add user')
    }
  }

  const handleRemoveUser = async username => {
    const confirm = window.confirm(`Remove ${username} from this room?`)
    if (!confirm) return

    try {
      await removeUserFromRoom(roomName, username)
      loadMembers()
    } catch (err) {
      console.error('Failed to remove user:', err)
      alert(err.response?.data?.detail || 'Failed to remove user')
    }
  }

  // Users not in the room
  const availableUsers = allUsers.filter(
    user => !members.find(m => m.username === user.username)
  )

  if (roomType === 'dm') {
    return (
      <div className='room-settings-overlay' onClick={onClose}>
        <div className='room-settings-modal' onClick={e => e.stopPropagation()}>
          <div className='room-settings-header'>
            <h2>DM Settings</h2>
            <button onClick={onClose}>
              <X size={24} />
            </button>
          </div>
          <div className='room-settings-content'>
            <p>DM rooms cannot be modified.</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className='room-settings-overlay' onClick={onClose}>
      <div className='room-settings-modal' onClick={e => e.stopPropagation()}>
        <div className='room-settings-header'>
          <h2>Room Settings: {roomName}</h2>
          <button onClick={onClose}>
            <X size={24} />
          </button>
        </div>

        <div className='room-settings-content'>
          {loading ? (
            <div className='loading'>Loading members...</div>
          ) : (
            <>
              <div className='members-section'>
                <h3>Members ({members.length})</h3>

                <div className='members-list'>
                  {members.map(member => (
                    <div key={member.id} className='member-item'>
                      <Avatar
                        avatarUrl={member.avatar_url}
                        username={member.username}
                        size='small'
                      />
                      <span className='member-name'>
                        {member.username}
                        {member.is_owner && (
                          <Crown
                            size={20}
                            className='owner-icon'
                            title='Room Owner'
                          />
                        )}
                      </span>

                      {isOwner && !member.is_owner && (
                        <button
                          className='remove-user-btn'
                          onClick={() => handleRemoveUser(member.username)}
                          title='Remove user'
                        >
                          <UserMinus size={20} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {isOwner && (
                <div className='add-user-section'>
                  {!addingUser ? (
                    <button
                      className='add-user-toggle-btn'
                      onClick={() => setAddingUser(true)}
                    >
                      <UserPlus size={20} />
                      Add User
                    </button>
                  ) : (
                    <div className='add-user-form'>
                      <select
                        value={selectedUser}
                        onChange={e => setSelectedUser(e.target.value)}
                      >
                        <option value=''>Select a user...</option>
                        {availableUsers.map(user => (
                          <option key={user.id} value={user.username}>
                            {user.username}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={handleAddUser}
                        disabled={!selectedUser}
                        className='add-user-btn'
                      >
                        Add
                      </button>
                      <button
                        onClick={() => {
                          setAddingUser(false)
                          setSelectedUser('')
                        }}
                        className='cancel-btn'
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}

              {!isOwner && (
                <p className='not-owner-message'>
                  Only the room owner can manage members.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default RoomSettings
