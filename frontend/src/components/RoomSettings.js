import { fingerprint } from '../services/fingerprints'
import React, { useState, useEffect, useRef } from 'react'
import {
  X,
  UserPlus,
  UserMinus,
  Crown,
  Camera,
  Clock,
  Image,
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
  deleteRoom,
  setRoomBackground
} from '../services/api'
import Avatar from './Avatar'
import Utils from './Utils'
import StatusDot from './StatusDot'
import { useName } from '../utils/people'
import { BACKGROUNDS, backgroundImage } from '../utils/backgrounds'
import './RoomSettings.css'

function RoomSettings ({
  roomData,
  background,
  allUsers,
  onShowPerson,
  setToast,
  onClose,
  onRoomUpdate
}) {
  const [members, setMembers] = useState([])
  const name = useName()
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
  const confirmRef = useRef(null)
  const cancelDeleteRef = useRef(null)
  const [deleting, setDeleting] = useState(false)
  const [membersError, setMembersError] = useState(false)
  const [settingsFailed, setSettingsFailed] = useState(false)
  const [settingsReady, setSettingsReady] = useState(false)
  const roomName = roomData.display_name || roomData.name
  const [deleteStep, setDeleteStep] = useState(1)

  const avatarInputRef = useRef(null)
  const nameInputRef = useRef(null)

  useEffect(() => {
    loadMembers()
    loadSettings()
  }, [roomData.name])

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
      setMembersError(false)
      setLoading(true)
      const response = await getRoomMembers(roomData.name)
      setMembers(await Promise.all(response.data.members.map(async member => ({
        ...member, fingerprint: await fingerprint(member.public_key)
      }))))
      setIsOwner(response.data.is_owner)
    } catch (err) {
      setMembersError(true)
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
      setSettingsReady(true)
    } catch (err) {
      setSettingsFailed(true)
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

  const handleBackground = async chosen => {
    onRoomUpdate(roomData.name, { background: chosen })
    try {
      await setRoomBackground(roomData.name, chosen)
      // Again, for a room list asked for while this was being saved
      onRoomUpdate(roomData.name, { background: chosen })
    } catch (err) {
      console.error('Failed to save background:', err)
      onRoomUpdate(roomData.name, { background })
      setToast({ message: 'Could not save the background. Please try again.', type: 'error' })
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
    const confirm = window.confirm(`Remove ${name(username)} from this room?`)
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

      onRoomUpdate(roomData.name, { avatar_url: response.data.avatar_url })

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

      onRoomUpdate(roomData.name, { display_name: response.data.display_name })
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
      e.stopPropagation()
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
    confirmRef.current.showModal()
    cancelDeleteRef.current.focus()
  }

  const handleDeleteConfirm = async () => {
    if (deleteStep === 1) {
      // First confirmation - move to second step
      cancelDeleteRef.current.focus()
      setDeleteStep(2)
      return
    }

    if (deleting) return
    setDeleting(true)
    try {
      await deleteRoom(roomData.name)
      setToast({
        message: `Deleted ${roomData.display_name || roomData.name}`,
        type: 'success'
      })
      confirmRef.current?.close()
      setDeleteStep(1)
      onClose()
      // Refresh will happen via socket event
    } catch (err) {
      console.error('Failed to delete room:', err)
      setToast({
        message: err.response?.data?.detail || 'Failed to delete room',
        type: 'error'
      })
      confirmRef.current?.close()
      setDeleteStep(1)
    } finally {
      setDeleting(false)
    }
  }

  // Users not in the room
  const availableUsers = allUsers.filter(
    user => !members.find(m => m.username === user.username)
  )

  return (
    <aside className='room-preferences' aria-label='Room settings'
      onKeyDown={event => {
        if (event.key === 'Escape' && !confirmRef.current?.open) onClose()
      }}>
      <div className='room-settings-header'>
        <div>
          <h2>{roomData.room_type === 'dm' ? 'Conversation details' : 'Room settings'}</h2>
          <span>{roomName}</span>
        </div>
        <button autoFocus aria-label='Close settings' onClick={onClose}><X size={20} /></button>
      </div>
      <div className='room-settings-content'>
        {loading ? (
          <p role='status'>Loading members...</p>
        ) : membersError ? (
          <button onClick={loadMembers}>Retry loading members</button>
        ) : (
          <>
              {/* Room Info Section - only for non-DM rooms */}
              {roomData.room_type !== 'dm' && (
                <div className='settings-section room-info-section'>
                  {/* Avatar */}
                  <div className='room-info-header'>
                    <div className='avatar-upload-section'>
                      <Avatar avatarUrl={roomData.avatar_url} username={roomName} size='medium' className='group-avatar' />
                      <button
                        className='upload-avatar-btn'
                        onClick={() => avatarInputRef.current?.click()}
                        disabled={uploadingAvatar}
                      >
                        <Camera size={18} />
                        {uploadingAvatar ? 'Uploading...' : 'Change photo'}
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
                    <label htmlFor='room-name-input'>Room name</label>
                    {editingName ? (
                      <div className='name-edit-container'>
                        <input
                          id='room-name-input' ref={nameInputRef}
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

              <fieldset className='settings-section background-section'>
                <legend><Image size={20} /> Chat background</legend>
                <p className='settings-description'>Only you see this, on all your devices</p>
                <div className='background-options'>
                  {BACKGROUNDS.map(({ id, name }) => (
                    <label key={name}>
                      <input type='radio' name='background' checked={background === id} onChange={() => handleBackground(id)} />
                      <span className='background-tile' style={{ backgroundImage: backgroundImage(id) }} />
                      {name}
                    </label>
                  ))}
                </div>
              </fieldset>

              {/* Slow mode Settings */}
              {isOwner && !settingsReady && roomData.room_type !== 'dm' && settingsFailed && (
                <button onClick={loadSettings}>Retry loading slow mode</button>
              )}
              {isOwner && settingsReady && roomData.room_type !== 'dm' && (
                <div className='settings-section'>
                  <h3>
                    <Clock size={20} /> Slow mode
                  </h3>
                  <p className='settings-description'>
                    Limit how often members can send messages
                  </p>

                  <div className='slow-mode-toggle'>
                    <label className='toggle-switch'>
                      <input
                        type='checkbox' aria-label='Slow mode' role='switch'
                        checked={slowModeEnabled}
                        onChange={handleSlowModeToggle}
                      />
                    </label>
                    <span>{slowModeEnabled ? 'Enabled' : 'Disabled'}</span>
                  </div>

                  {slowModeEnabled && (
                    <div className='slow-mode-interval'>
                      <label htmlFor='message-interval'>Message interval</label>
                      <select
                        id='message-interval' value={slowModeInterval}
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
                        <button className='member-avatar' title={`About ${name(member.username)}`}
                          aria-label={`About ${name(member.username)}`} onClick={() => onShowPerson(member.id)}>
                          <Avatar
                            avatarUrl={member.avatar_url}
                            username={member.username}
                            size='medium'
                          />
                          <StatusDot person={allUsers.find(user => user.id === member.id) ?? member} />
                        </button>
                        <div className='member-name'>
                          {name(member.username)}
                          {roomData.room_type !== 'dm' && member.is_owner && (
                            <Crown
                              size={20}
                              className='owner-icon'
                              title='Room Owner'
                            />
                          )}
                          {member.fingerprint && (
                            <details>
                              <summary>Verify encryption key</summary>
                              Compare this SHA-256 fingerprint in person or by phone.
                              <div><code>{member.fingerprint}</code></div>
                            </details>
                          )}
                        </div>

                        {roomData.room_type !== 'dm' &&
                          isOwner &&
                          !member.is_owner && (
                            <button
                              className='remove-user-btn'
                              onClick={() => handleRemoveUser(member.username)}
                              title={`Remove ${name(member.username)}`}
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
                      Add member
                    </button>
                  ) : (
                    <div className='add-user-form'>
                      <select
                        aria-label='New member' value={selectedUser}
                        onChange={e => setSelectedUser(e.target.value)}
                      >
                        <option value=''>Select a user...</option>
                        {availableUsers.map(user => (
                          <option key={user.id} value={user.username}>
                            {user.display_name}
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

          {!loading && !membersError && roomData.room_type !== 'dm' && (
            <div className='room-actions-section'>
              {isOwner ? (
                <button className='delete-room-btn' onClick={handleDeleteRoomClick}>
                  <Trash2 size={16} /> Delete room
                </button>
              ) : (
                <button className='leave-room-btn' onClick={handleLeaveRoom}>
                  <LogOut size={16} /> Leave room
                </button>
              )}
            </div>
          )}
      </div>
      <dialog ref={confirmRef} aria-labelledby='delete-heading' aria-describedby='delete-description'
        onCancel={event => { if (deleting) event.preventDefault() }}>
        <h3 id='delete-heading'>{deleteStep === 1 ? 'Delete this room?' : 'Permanently delete this room?'}</h3>
        <p id='delete-description'>
          {deleteStep === 1
            ? `Everyone will lose access to "${roomName}" and its messages.`
            : `Deleting "${roomName}" removes all its messages and reactions. This cannot be undone.`}
        </p>
        <div>
          <button ref={cancelDeleteRef} disabled={deleting} onClick={() => confirmRef.current.close()}>Cancel</button>
          <button disabled={deleting} className={deleteStep === 2 ? 'confirm-delete' : ''}
            onClick={handleDeleteConfirm}>
            {deleting ? 'Deleting...' : deleteStep === 1 ? 'Continue' : 'Permanently delete'}
          </button>
        </div>
      </dialog>
    </aside>
  )
}

export default RoomSettings
