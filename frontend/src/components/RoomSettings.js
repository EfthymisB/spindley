import { fingerprint } from '../services/fingerprints'
import React, { useState, useEffect, useRef } from 'react'
import {
  X,
  UserPlus,
  UserMinus,
  Crown,
  Camera,
  Clock,
  Edit2,
  Check,
  LogOut,
  Trash2,
  CalendarPlus,
  MessagesSquare,
  ImageUp,
  FileVideo,
  Mic
} from 'lucide-react'
import {
  addUserToRoom,
  getRoomMembers,
  getRoomSettings,
  removeUserFromRoom,
  updateRoomDisplayName,
  updateRoomSettings,
  uploadRoomAvatar,
  leaveRoom,
  deleteRoom
} from '../services/api'
import { getFullMediaUrl } from '../config'
import Avatar from './Avatar'
import ConfirmModal from './ConfirmModal'
import Utils from './Utils'
import './RoomSettings.css'

function RoomSettings ({
  roomData,
  allUsers,
  setToast,
  onClose,
  onAvatarUpdate,
  onDisplayNameUpdate
}) {
  const [members, setMembers] = useState([])
  const [isOwner, setIsOwner] = useState(false)
  const [loading, setLoading] = useState(true)
  const [addingUser, setAddingUser] = useState(false)
  const [selectedUser, setSelectedUser] = useState('')
  const [slowModeEnabled, setSlowModeEnabled] = useState(false)
  const [slowModeInterval, setSlowModeInterval] = useState(5)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [editingName, setEditingName] = useState(false)
  const [newDisplayName, setNewDisplayName] = useState(
    roomData.display_name || roomData.name
  )
  const [updatingName, setUpdatingName] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteStep, setDeleteStep] = useState(1)

  const avatarInputRef = useRef(null)
  const nameInputRef = useRef(null)

  useEffect(() => {
    loadMembers()
    loadSettings()
  }, [roomData])

  useEffect(() => {
    setNewDisplayName(roomData.display_name || roomData.name)
  }, [roomData.display_name, roomData.name])

  useEffect(() => {
    if (editingName && nameInputRef.current) {
      nameInputRef.current.focus()
      nameInputRef.current.select()
    }
  }, [editingName])

  const loadMembers = async () => {
    try {
      setLoading(true)
      const response = await getRoomMembers(roomData.name)
      setMembers(await Promise.all(response.data.members.map(async member => ({
        ...member, fingerprint: await fingerprint(member.public_key)
      }))))
      setIsOwner(response.data.is_owner)
    } catch (err) {
      console.error('Failed to load members:', err)
      setToast({
        message: 'Failed to load room members',
        type: 'error'
      })
    } finally {
      setLoading(false)
    }
  }

  const loadSettings = async () => {
    try {
      const response = await getRoomSettings(roomData.name)
      setSlowModeEnabled(response.data.slow_mode_enabled)
      setSlowModeInterval(response.data.slow_mode_interval)
      setIsOwner(response.data.is_owner)
    } catch (err) {
      console.error('Failed to load settings:', err)
    }
  }

  const handleSlowModeToggle = async () => {
    try {
      await updateRoomSettings(roomData.name, {
        slow_mode_enabled: !slowModeEnabled
      })
      setSlowModeEnabled(!slowModeEnabled)
    } catch (err) {
      console.error('Failed to update slow mode:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to update slow mode',
        type: 'error'
      })
    }
  }

  const handleSlowModeIntervalChange = async newInterval => {
    try {
      await updateRoomSettings(roomData.name, {
        slow_mode_interval: newInterval
      })
      setSlowModeInterval(newInterval)
    } catch (err) {
      console.error('Failed to update interval:', err)

      setToast({
        message: err.response?.data?.detail || 'Failed to update interval',
        type: 'error'
      })
    }
  }

  const handleAddUser = async () => {
    if (!selectedUser) return

    try {
      await addUserToRoom(roomData.name, selectedUser)
      setAddingUser(false)
      setSelectedUser('')
      loadMembers()
    } catch (err) {
      console.error('Failed to add user:', err)

      setToast({
        message: err.response?.data?.detail || 'Failed to add user',
        type: 'error'
      })
    }
  }

  const handleRemoveUser = async username => {
    const confirm = window.confirm(`Remove ${username} from this room?`)
    if (!confirm) return

    try {
      await removeUserFromRoom(roomData.name, username)
      loadMembers()
    } catch (err) {
      console.error('Failed to remove user:', err)

      setToast({
        message: err.response?.data?.detail || 'Failed to remove user',
        type: 'error'
      })
    }
  }

  const handleAvatarChange = async e => {
    const file = e.target.files[0]
    if (!file) return

    // Validate
    if (!file.type.startsWith('image/')) {
      setToast({
        message: 'Please select an image file.',
        type: 'error'
      })
      return
    }

    if (file.size > 2 * 1024 * 1024) {
      setToast({
        message: 'Image too large. Maximum size: 2MB',
        type: 'error'
      })
      return
    }

    setUploadingAvatar(true)
    try {
      const response = await uploadRoomAvatar(roomData.name, file)

      // Update UI
      if (onAvatarUpdate) {
        onAvatarUpdate(roomData.name, response.data.avatar_url)
      }

      roomData.avatar_url = response.data.avatar_url

      setToast({
        message: 'Room avatar updated!',
        type: 'success'
      })
    } catch (err) {
      console.error('Failed to upload avatar:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to upload avatar',
        type: 'error'
      })
    } finally {
      setUploadingAvatar(false)
      e.target.value = ''
    }
  }

  const handleDisplayNameSave = async () => {
    const trimmedName = newDisplayName.trim()

    if (!trimmedName) {
      setToast({
        message: 'Display name cannot be empty',
        type: 'warning'
      })
      return
    }

    if (trimmedName === (roomData.display_name || roomData.name)) {
      setEditingName(false)
      return
    }

    setUpdatingName(true)
    try {
      console.log(
        '📥 Updating display name...from',
        roomData.display_name,
        'to',
        trimmedName
      )
      const response = await updateRoomDisplayName(roomData.name, trimmedName)

      if (onDisplayNameUpdate) {
        onDisplayNameUpdate(roomData.name, response.data.display_name)
      }

      setEditingName(false)
    } catch (err) {
      console.error('Failed to update display name:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to update display name',
        type: 'error'
      })
    } finally {
      setUpdatingName(false)
    }
  }

  const handleDisplayNameCancel = () => {
    setNewDisplayName(roomData.display_name || roomData.name)
    setEditingName(false)
  }

  const handleDisplayNameKeyPress = e => {
    if (e.key === 'Enter') {
      handleDisplayNameSave()
    } else if (e.key === 'Escape') {
      handleDisplayNameCancel()
    }
  }

  const handleLeaveRoom = async () => {
    if (
      !window.confirm(
        `Are you sure you want to leave ${
          roomData.display_name || roomData.name
        }?`
      )
    ) {
      return
    }

    try {
      await leaveRoom(roomData.name)
      setToast({
        message: `Left ${roomData.display_name || roomData.name}`,
        type: 'success'
      })
      onClose()
      // Refresh will happen via socket event
    } catch (err) {
      console.error('Failed to leave room:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to leave room',
        type: 'error'
      })
    }
  }

  const handleDeleteRoomClick = () => {
    setDeleteStep(1)
    setShowDeleteConfirm(true)
  }

  const handleDeleteConfirm = async () => {
    if (deleteStep === 1) {
      // First confirmation - move to second step
      setDeleteStep(2)
      return
    }

    // Second confirmation - actually delete
    try {
      await deleteRoom(roomData.name)
      setToast({
        message: `Deleted ${roomData.display_name || roomData.name}`,
        type: 'success'
      })
      setShowDeleteConfirm(false)
      setDeleteStep(1)
      onClose()
      // Refresh will happen via socket event
    } catch (err) {
      console.error('Failed to delete room:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to delete room',
        type: 'error'
      })
      setShowDeleteConfirm(false)
      setDeleteStep(1)
    }
  }

  const handleDeleteCancel = () => {
    setShowDeleteConfirm(false)
    setDeleteStep(1)
  }

  // Users not in the room
  const availableUsers = allUsers.filter(
    user => !members.find(m => m.username === user.username)
  )

  return (
    <div className='room-settings-overlay' onClick={onClose}>
      <div className='room-settings-modal' onClick={e => e.stopPropagation()}>
        <div className='room-settings-header'>
          <h2>Room Settings: {roomData.display_name || roomData.name}</h2>
          <button onClick={onClose}>
            <X size={24} />
          </button>
        </div>

        <div className='room-settings-content'>
          {loading ? (
            <div className='loading'>Loading members...</div>
          ) : (
            <>
              {/* Room Info Section - only for non-DM rooms */}
              {roomData.room_type !== 'dm' && (
                <div className='settings-section room-info-section'>
                  {/* Avatar */}
                  <div className='room-info-header'>
                    <div className='avatar-upload-section'>
                      <div className='current-avatar'>
                        {roomData.avatar_url ? (
                          <img
                            src={getFullMediaUrl(roomData.avatar_url)}
                            alt={roomData.name}
                          />
                        ) : (
                          <Avatar
                            username={roomData.display_name || roomData.name}
                            size='xxl'
                          />
                        )}
                      </div>

                      <button
                        className='upload-avatar-btn'
                        onClick={() => avatarInputRef.current?.click()}
                        disabled={uploadingAvatar}
                      >
                        <Camera size={18} />
                        {uploadingAvatar ? 'Uploading...' : 'Change Avatar'}
                      </button>

                      <input
                        ref={avatarInputRef}
                        type='file'
                        accept='image/*'
                        onChange={handleAvatarChange}
                        style={{ display: 'none' }}
                      />
                    </div>
                  </div>

                  {/* Display Name */}
                  <div className='room-display-name-section'>
                    <label>Room Name</label>
                    {editingName ? (
                      <div className='name-edit-container'>
                        <input
                          ref={nameInputRef}
                          type='text'
                          value={newDisplayName}
                          onChange={e => setNewDisplayName(e.target.value)}
                          onKeyDown={handleDisplayNameKeyPress}
                          disabled={updatingName}
                          maxLength={100}
                          className='name-edit-input'
                        />
                        <div className='name-edit-actions'>
                          <button
                            onClick={handleDisplayNameSave}
                            disabled={updatingName}
                            className='name-save-btn'
                            title='Save'
                          >
                            <Check size={18} />
                          </button>
                          <button
                            onClick={handleDisplayNameCancel}
                            disabled={updatingName}
                            className='name-cancel-btn'
                            title='Cancel'
                          >
                            <X size={18} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className='name-display-container'>
                        <h3>{roomData.display_name || roomData.name}</h3>
                        <button
                          onClick={() => setEditingName(true)}
                          className='name-edit-btn'
                          title='Edit name'
                        >
                          <Edit2 size={18} />
                        </button>
                      </div>
                    )}
                    <p className='settings-description'>
                      Any member can change the room name
                    </p>
                  </div>
                </div>
              )}

              {/* Slow Mode Settings */}
              {isOwner && roomData.room_type !== 'dm' && (
                <div className='settings-section'>
                  <h3>
                    <Clock size={20} /> Slow Mode
                  </h3>
                  <p className='settings-description'>
                    Limit how often members can send messages
                  </p>

                  <div className='slow-mode-toggle'>
                    <label className='toggle-switch'>
                      <input
                        type='checkbox'
                        checked={slowModeEnabled}
                        onChange={handleSlowModeToggle}
                      />
                      <span className='toggle-slider'></span>
                    </label>
                    <span>{slowModeEnabled ? 'Enabled' : 'Disabled'}</span>
                  </div>

                  {slowModeEnabled && (
                    <div className='slow-mode-interval'>
                      <label>Message interval (seconds)</label>
                      <select
                        value={slowModeInterval}
                        onChange={e =>
                          handleSlowModeIntervalChange(parseInt(e.target.value))
                        }
                      >
                        <option value={5}>5 seconds</option>
                        <option value={10}>10 seconds</option>
                        <option value={30}>30 seconds</option>
                        <option value={60}>1 minute</option>
                        <option value={300}>5 minutes</option>
                        <option value={600}>10 minutes</option>
                        <option value={3600}>1 hour</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className='members-section'>
                <h3>Members ({members.length})</h3>

                <div className='members-list'>
                  {members.map(member => (
                    <div key={member.id} className='member-item'>
                      <div className='member-item-layout'>
                        <div className='member-avatar'>
                          <Avatar
                            avatarUrl={member.avatar_url}
                            username={member.username}
                            size='medium'
                          />
                          <span
                            className={`status-dot ${
                              member.is_online ? 'online' : 'offline'
                            }`}
                            title={member.is_online ? 'Online' : 'Offline'}
                          ></span>
                        </div>
                        <span className='member-name'>
                          {member.username}
                          {member.fingerprint && (
                            <details style={{ whiteSpace: 'normal', fontSize: '0.8rem' }}>
                              <summary>Verify encryption key</summary>
                              Compare this SHA-256 fingerprint in person or by phone.
                              <div><code>{member.fingerprint}</code></div>
                            </details>
                          )}
                          {roomData.room_type !== 'dm' && member.is_owner && (
                            <Crown
                              size={20}
                              className='owner-icon'
                              title='Room Owner'
                            />
                          )}
                        </span>

                        {roomData.room_type !== 'dm' &&
                          isOwner &&
                          !member.is_owner && (
                            <button
                              className='remove-user-btn'
                              onClick={() => handleRemoveUser(member.username)}
                              title='Remove user'
                            >
                              <UserMinus size={20} />
                            </button>
                          )}
                      </div>
                      <div className='member-room-statistics'>
                        <span
                          className='member-room-statistic'
                          title='Member since'
                        >
                          <CalendarPlus size={20} />
                          {new Date(member.joined_at).toLocaleDateString()}
                        </span>

                        <span
                          className='member-room-statistic'
                          title='Messages sent'
                        >
                          <MessagesSquare size={20} />
                          {member.message_counts.text || 0}
                        </span>

                        <span
                          className='member-room-statistic'
                          title='Images sent'
                        >
                          <ImageUp size={20} />
                          {member.message_counts.image || 0}
                        </span>

                        <span
                          className='member-room-statistic'
                          title='Video sent'
                        >
                          <FileVideo size={20} />
                          {member.message_counts.video || 0}
                        </span>

                        <span
                          className='member-room-statistic'
                          title='Voice memo sent'
                        >
                          <Mic size={20} />
                          {member.message_counts.voice_memo || 0}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {isOwner && roomData.room_type !== 'dm' && (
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

              {!isOwner && roomData.room_type !== 'dm' && (
                <p className='not-owner-message'>
                  Only the room owner can manage members.
                </p>
              )}
            </>
          )}

          {/* Leave/Delete Room Actions */}
          <div className='room-actions-section'>
            <h3>Room Actions</h3>

            {
              roomData.room_type === 'dm' ? (
                <div className='not-owner-message'>
                  Cannot make changes in DM room.
                </div>
              ) : (
                <>
                  {!isOwner && (
                    <button
                      className='leave-room-btn'
                      onClick={handleLeaveRoom}
                    >
                      <LogOut size={16} />
                      Leave Room
                    </button>
                  )}
                  {isOwner && (
                    <button
                      className='delete-room-btn'
                      onClick={handleDeleteRoomClick}
                    >
                      <Trash2 size={16} />
                      Delete Room
                    </button>
                  )}
                </>
              )
              // )
            }
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <ConfirmModal
          title={deleteStep === 1 ? 'Delete Room?' : 'Are you absolutely sure?'}
          message={
            deleteStep === 1
              ? `Are you sure you want to DELETE ${
                  roomData.display_name || roomData.name
                }? This will remove all messages and members. This action cannot be undone!`
              : 'This is permanent and cannot be reversed! All messages, reactions, and room data will be permanently deleted.'
          }
          confirmText={deleteStep === 1 ? 'Yes, Delete' : 'Permanently Delete'}
          cancelText='Cancel'
          onConfirm={handleDeleteConfirm}
          onCancel={handleDeleteCancel}
          variant='danger'
        />
      )}
    </div>
  )
}

export default RoomSettings
