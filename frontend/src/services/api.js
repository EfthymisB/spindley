import axios from 'axios'

// Detect environment
const isDevelopment = window.location.hostname === 'localhost'
const API_URL = isDevelopment ? 'http://localhost:8000/api' : '/api'

const api = axios.create({
  baseURL: API_URL
})

// Store the current session token (for unverified sessions)
// This allows API calls during E2EE setup without persisting to storage
let currentSessionToken = null

export const setSessionToken = token => {
  currentSessionToken = token
}

export const clearSessionToken = () => {
  currentSessionToken = null
}

// Add token to requests
api.interceptors.request.use(config => {
  // Use currentSessionToken (for unverified sessions) or localStorage (for verified sessions)
  const token = currentSessionToken || localStorage.getItem('token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

export const register = (username, email, password) =>
  api.post('/register', { username, email, password })

export const login = (username, password) => {
  const formData = new FormData()
  formData.append('username', username)
  formData.append('password', password)
  return api.post('/token', formData)
}

export const getMediaTypes = () => api.get('/media-config')

// ENCRYPTION ENDPOINTS
export const updatePublicKey = publicKey =>
  api.post('/users/me/public-key', { public_key: publicKey })

export const getUserPublicKey = userId => api.get(`/users/${userId}/public-key`)

export const updateRoomKeys = (roomName, encryptedKeys) =>
  api.post(`/rooms/${roomName}/keys`, { encrypted_keys: encryptedKeys })

export const getRoomKeys = roomName => api.get(`/rooms/${roomName}/keys`)

export const getMessages = (
  room = 'general',
  limit = 25,
  beforeMessageId = null
) => {
  let url = `/messages?room=${encodeURIComponent(room)}&limit=${limit}`
  if (beforeMessageId) {
    url += `&before=${beforeMessageId}`
  }
  return api.get(url)
}

export const editMessage = (messageId, newContent) => {
  return api.put(`/messages/${messageId}`, {
    new_content: newContent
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

export const getUsers = () => api.get('/users')

export const getAllUsersStatus = () => api.get('/all-users-status')

export const getCurrentUser = () => api.get('/users/me')

export const createRoom = (name, room_type, member_ids) =>
  api.post('/rooms', { name, room_type, member_ids })

export const createDM = target_user_id =>
  api.post('/rooms/dm', { target_user_id })

export const getRoomMembers = roomName => {
  return api.get(`/rooms/${roomName}/members`)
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
  return api.post(`/rooms/${roomName}/toggle-mute`)
}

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

  return api.post(`/rooms/${roomName}/avatar`, formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export const uploadMedia = (room, file, thumbnail = null) => {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('room', room)

  if (thumbnail) {
    formData.append('thumbnail', thumbnail)
  }

  return api.post('/upload-media', formData, {
    params: { room },
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export const getRoomSettings = roomName => {
  return api.get(`/rooms/${roomName}/settings`)
}

export const updateRoomSettings = (roomName, settings) => {
  return api.put(`/rooms/${roomName}/settings`, settings)
}

export const updateRoomDisplayName = (roomName, displayName) => {
  return api.put(`/rooms/${roomName}/display-name`, {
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
export const uploadEncryptedPrivateKey = encryptedPrivateKey => {
  return api.post('/users/me/encrypted-private-key', {
    encrypted_private_key: encryptedPrivateKey
  })
}

export const getEncryptedPrivateKey = () => {
  return api.get('/users/me/encrypted-private-key')
}

export const setupTOTP = () => {
  return api.post('/users/me/totp/setup')
}

export const enableTOTP = token => {
  return api.post('/users/me/totp/enable', { token })
}

export const verifyTOTP = token => {
  return api.post('/users/me/totp/verify', { token })
}

export const getTOTPStatus = () => {
  return api.get('/users/me/totp/status')
}

// Room management
export const leaveRoom = roomName => {
  return api.post(`/rooms/${roomName}/leave`)
}

export const deleteRoom = roomName => {
  return api.delete(`/rooms/${roomName}`)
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
  return api.get(`/rooms/${roomName}/threads`)
}

export default api
