import axios from 'axios'
import { getApiUrl, iceServers } from '../config'

const api = axios.create({
  baseURL: getApiUrl(),
  withCredentials: true,
  headers: { 'X-Chat-Request': '1' }
})

function checkedResponse (request, valid) {
  return request.then(response => {
    if (!valid(response.data)) {
      throw new Error('Unexpected chat server response')
    }
    return response
  })
}

const validSession = data => Number.isInteger(data?.user_id) &&
  Boolean(data.username) && typeof data.requires_totp === 'boolean'

export const register = (username, email, password, invitation) =>
  checkedResponse(api.post('/register', { username, email, password, invitation }), validSession)

export const login = (username, password) => {
  const formData = new FormData()
  formData.append('username', username)
  formData.append('password', password)
  return checkedResponse(api.post('/token', formData), validSession)
}

export const getMediaTypes = () => api.get('/media-config')

// Without the relay a call can still connect directly, so a failure here must not block it.
export const getIceServers = async () => {
  try {
    const { data } = await api.get('/ice-servers', { timeout: 5000 })
    return [...iceServers, ...data]
  } catch (err) {
    console.error('Call relay unavailable:', err.message)
    return iceServers
  }
}

// ENCRYPTION ENDPOINTS
export const updatePublicKey = publicKey =>
  api.post('/users/me/public-key', { public_key: publicKey })

export const getUserPublicKey = userId => api.get(`/users/${userId}/public-key`)

export const updateRoomKeys = (roomName, encryptedKeys) =>
  api.post(`/rooms/${encodeURIComponent(roomName)}/keys`, { encrypted_keys: encryptedKeys })

export const getRoomKeys = roomName => api.get(`/rooms/${encodeURIComponent(roomName)}/keys`)

export const getMessages = (
  room = 'general',
  limit = 25,
  beforeMessageId = null,
  signal
) => {
  let url = `/messages?room=${encodeURIComponent(room)}&limit=${limit}`
  if (beforeMessageId) {
    url += `&before=${beforeMessageId}`
  }
  return api.get(url, { signal, timeout: 20000 })
}

// shortcut: shows the newest 100 starred messages of a room, add paging if anyone saves more
export const getStarredMessages = room =>
  api.get('/messages', { params: { room, starred: true, limit: 100 } })

export const starMessage = (messageId, starred) =>
  starred ? api.put(`/messages/${messageId}/star`) : api.delete(`/messages/${messageId}/star`)

export const editMessage = (messageId, newContent, keyVersion) => {
  return api.put(`/messages/${messageId}`, {
    new_content: newContent,
    key_version: keyVersion
  })
}

export const deleteMessage = messageId => {
  return api.delete(`/messages/${messageId}`)
}

export const markMessagesAsRead = messageIds => {
  return api.post('/messages/mark-read', {
    message_ids: messageIds
  })
}

export const getMessageReceipts = messageId => {
  return api.get(`/messages/${messageId}/receipts`)
}

export const getRooms = () => api.get('/rooms')

export const getLinkPreview = url => api.post('/link-preview', { url })

export const getUsers = () => api.get('/users')

export const getAllUsersStatus = () => api.get('/all-users-status')

export const getCurrentUser = () => api.get('/users/me')

export const updateProfile = change => api.put('/users/me', change)

export const changePassword = (password, otp, newPassword) =>
  api.post('/users/me/password', { password, otp, new_password: newPassword })

export const signOutOtherDevices = () => api.post('/logout?other_devices=true')

export const sendFeedback = form =>
  api.post('/feedback', form, { headers: { 'Content-Type': 'multipart/form-data' } })

export const getFeedback = () => api.get('/feedback')

export const markFeedback = (id, state) => api.put(`/feedback/${id}`, { state })

export const getAccounts = () => api.get('/admin/users')

export const getAppStats = () => api.get('/admin/stats')

export const manageAccount = (userId, action, confirmation) =>
  api.post(`/admin/users/${userId}`, { action, ...confirmation })

export const inviteUser = email => api.post('/admin/invitations', { email })

export const cancelInvitation = id => api.delete(`/admin/invitations/${id}`)

export const startPasswordReset = code => api.post('/password-reset/start', { code })

export const finishPasswordReset = (code, newPassword, proof) =>
  api.post('/password-reset', { code, new_password: newPassword, proof })

export const createRoom = (name, room_type, member_ids) =>
  api.post('/rooms', { name, room_type, member_ids })

export const createDM = target_user_id =>
  api.post('/rooms/dm', { target_user_id })

export const getRoomMembers = roomName => {
  return api.get(`/rooms/${encodeURIComponent(roomName)}/members`)
}

export const addUserToRoom = (roomName, username) => {
  return api.post('/rooms/members/add', {
    room_name: roomName,
    username: username
  })
}

export const removeUserFromRoom = (roomName, username) => {
  return api.post('/rooms/members/remove', {
    room_name: roomName,
    username: username
  })
}

export const markRoomAsRead = room_name =>
  api.post(`/messages/${encodeURIComponent(room_name)}/mark_read`)

export const toggleRoomMute = roomName => {
  return api.post(`/rooms/${encodeURIComponent(roomName)}/toggle-mute`)
}

export const setRoomBackground = (roomName, background) =>
  api.put(`/rooms/${encodeURIComponent(roomName)}/background`, { background })

export const getActivityStats = () => api.get('/stats/activity')

export const uploadVoiceMemo = (room, audioBlob) => {
  const formData = new FormData()
  formData.append('file', audioBlob, 'voice-memo.webm')
  formData.append('room', room)

  return api.post('/upload-voice-memo', formData, {
    params: { room },
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export const uploadAvatar = imageFile => {
  const formData = new FormData()
  formData.append('file', imageFile)

  return api.post('/upload-avatar', formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export const uploadRoomAvatar = (roomName, file) => {
  const formData = new FormData()
  formData.append('file', file)

  return api.post(`/rooms/${encodeURIComponent(roomName)}/avatar`, formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export const uploadMedia = (room, file, thumbnail, signal) => {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('room', room)

  if (thumbnail) {
    formData.append('thumbnail', thumbnail)
  }

  return api.post('/upload-media', formData, {
    signal,
    params: { room },
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export const getRoomSettings = roomName => {
  return api.get(`/rooms/${encodeURIComponent(roomName)}/settings`)
}

export const updateRoomSettings = (roomName, settings) => {
  return api.put(`/rooms/${encodeURIComponent(roomName)}/settings`, settings)
}

export const updateRoomDisplayName = (roomName, displayName) => {
  return api.put(`/rooms/${encodeURIComponent(roomName)}/display-name`, {
    display_name: displayName
  })
}

// export const uploadMedia = formData => {
//   return api.post('/upload', formData, {
//     headers: {
//       'Content-Type': 'multipart/form-data'
//     }
//   })
// }

// E2EE Key Recovery & 2FA APIs
export const uploadEncryptedPrivateKey = (encryptedPrivateKey, password = '', otp = '') => {
  return api.post('/users/me/encrypted-private-key', {
    password, otp, encrypted_private_key: encryptedPrivateKey
  })
}

export const getEncryptedPrivateKey = () => {
  return checkedResponse(api.get('/users/me/encrypted-private-key'),
    data => typeof data?.has_backup === 'boolean' &&
      (data.public_key === null || Boolean(data.public_key)))
}

export const setupTOTP = () => {
  return checkedResponse(api.post('/users/me/totp/setup'),
    data => data?.qr_uri?.startsWith('otpauth://totp/') && Boolean(data.secret))
}

export const enableTOTP = token => {
  return api.post('/users/me/totp/enable', { token })
}

export const disableTOTP = (password, otp) =>
  api.post('/users/me/totp/disable', { password, otp })

export const verifyTOTP = token => {
  return api.post('/users/me/totp/verify', { token })
}

export const getTOTPStatus = () => {
  return api.get('/users/me/totp/status')
}

// Room management
export const leaveRoom = roomName => {
  return api.post(`/rooms/${encodeURIComponent(roomName)}/leave`)
}

export const deleteRoom = roomName => {
  return api.delete(`/rooms/${encodeURIComponent(roomName)}`)
}

// Message reactions
export const addMessageReaction = (messageId, reactionType) => {
  return api.post(`/messages/${messageId}/reactions/${reactionType}`)
}

export const getMessageReactions = messageId => {
  return api.get(`/messages/${messageId}/reactions`)
}

// Thread endpoints
export const createThread = (messageId, firstReply = '') => {
  return api.post('/threads/create', {
    message_id: messageId,
    first_reply: firstReply
  })
}

export const getThreadMessages = (messageId, limit = 50, before = null) => {
  const params = { limit }
  if (before) params.before = before
  return api.get(`/threads/${messageId}/messages`, { params })
}

export const getRoomThreads = roomName => {
  return api.get(`/rooms/${encodeURIComponent(roomName)}/threads`)
}

export default api

// Never attach credentials to an external or redirected media request.
export const fetchAttachment = url => {
  const target = new URL(url, window.location.origin)
  const apiOrigin = new URL(getApiUrl(), window.location.origin).origin
  if (target.origin !== apiOrigin || !/^\/api\/(media|voice-memos)\/[^/]+\.enc$/.test(target.pathname)) {
    throw new Error('Invalid attachment URL')
  }
  return fetch(target.href, { credentials: 'include', redirect: 'error' })
}
