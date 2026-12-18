// E2EE using Web Crypto API
import { BIP39_WORDLIST } from './bip39-wordlist'

const ALGORITHM = {
  name: 'RSA-OAEP',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256'
}

const AES_ALGORITHM = {
  name: 'AES-GCM',
  length: 256
}

// IndexedDB for private key storage
const DB_NAME = 'ChatAppE2EE'
const DB_VERSION = 1
const STORE_NAME = 'keys'

export class DecryptedMessageCache {
  constructor ({
    maxChats = 5,
    maxMessagesPerChat = 200,
    maxBytes = 15 * 1024 * 1024 // 15 MB
  } = {}) {
    this.maxChats = maxChats
    this.maxMessagesPerChat = maxMessagesPerChat
    this.maxBytes = maxBytes

    this.totalBytes = 0
    this.cache = new Map() // chatId -> Map(messageId -> { text, size })
  }

  estimateSize (decryptedContent) {
    return decryptedContent.length * 2 // UTF-16 estimate
  }

  set (message, decryptedContent) {
    const size = this.estimateSize(decryptedContent)

    if (!this.cache.has(message.room.name)) {
      this.cache.set(message.room.name, new Map())
    }

    const chatCache = this.cache.get(message.room.name)

    // If overwriting, adjust size
    if (chatCache.has(message.id)) {
      this.totalBytes -= chatCache.get(message.id).size
    }

    chatCache.set(message.id, { decryptedContent, size })
    this.totalBytes += size

    // Per-chat eviction
    while (chatCache.size > this.maxMessagesPerChat) {
      const oldestKey = chatCache.keys().next().value
      const entry = chatCache.get(oldestKey)
      this.totalBytes -= entry.size
      chatCache.delete(oldestKey)
    }

    // Global eviction
    while (this.totalBytes > this.maxBytes) {
      const oldestChatId = this.cache.keys().next().value
      const oldestChat = this.cache.get(oldestChatId)

      const oldestMsgId = oldestChat.keys().next().value
      const entry = oldestChat.get(oldestMsgId)

      this.totalBytes -= entry.size
      oldestChat.delete(oldestMsgId)

      if (oldestChat.size === 0) {
        this.cache.delete(oldestChatId)
      }
    }
  }

  get (message) {
    const chatCache = this.cache.get(message.room.name)
    if (!chatCache) return null

    const entry = chatCache.get(message.id)
    if (!entry) return null

    // Refresh LRU
    chatCache.delete(message.id)
    chatCache.set(message.id, entry)

    return entry.decryptedContent
  }

  invalidateMessage (message) {
    const chatCache = this.cache.get(message.room.name)
    if (!chatCache) return

    const entry = chatCache.get(message.id)
    if (!entry) return

    this.totalBytes -= entry.size
    chatCache.delete(message.id)
  }

  clear () {
    this.cache.clear()
    this.totalBytes = 0
  }
}

class CryptoService {
  constructor () {
    this.db = null
    this.keyPair = null
    this.groupKeys = {} // {roomName: CryptoKey} - current key
    this.groupKeyHistory = {} // {roomName: [CryptoKey]} - history of old keys
    this.messageCache = new DecryptedMessageCache() // Decrypted message cache
  }

  // Initialize IndexedDB
  async initDB () {
    // If already initialized and connection is open, return existing
    if (this.db && !this.db.close) {
      return Promise.resolve()
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)

      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        this.db = request.result

        // Handle database being closed unexpectedly
        this.db.onclose = () => {
          console.warn('IndexedDB connection closed unexpectedly')
          this.db = null
        }

        this.db.onversionchange = () => {
          this.db.close()
          this.db = null
        }

        resolve()
      }

      request.onupgradeneeded = event => {
        const db = event.target.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME)
        }
      }
    })
  }

  // Ensure database is ready before operations
  async ensureDB () {
    if (!this.db) {
      await this.initDB()
    }
  }

  // Generate RSA key pair
  async generateKeyPair () {
    const keyPair = await window.crypto.subtle.generateKey(
      ALGORITHM,
      true, // extractable
      ['encrypt', 'decrypt']
    )

    this.keyPair = keyPair
    return keyPair
  }

  // Export public key to base64
  async exportPublicKey () {
    const exported = await window.crypto.subtle.exportKey(
      'spki',
      this.keyPair.publicKey
    )
    const base64 = btoa(String.fromCharCode(...new Uint8Array(exported)))
    return base64
  }

  // Import public key from base64
  async importPublicKey (base64Key) {
    const binaryString = atob(base64Key)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    return await window.crypto.subtle.importKey(
      'spki',
      bytes,
      ALGORITHM,
      true,
      ['encrypt']
    )
  }

  // Export private key to JWK (for storage)
  async exportPrivateKey (privateKey) {
    return await window.crypto.subtle.exportKey('jwk', privateKey)
  }

  // Import private key from JWK
  async importPrivateKey (jwk) {
    return await window.crypto.subtle.importKey('jwk', jwk, ALGORITHM, true, [
      'decrypt'
    ])
  }

  // Save private key to IndexedDB
  async savePrivateKey (userId) {
    if (!this.keyPair) throw new Error('No key pair generated')

    await this.ensureDB()

    const jwk = await this.exportPrivateKey(this.keyPair.privateKey)

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([STORE_NAME], 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      const request = store.put(jwk, `privateKey_${userId}`)

      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  }

  // Load private key from IndexedDB
  async loadPrivateKey (userId) {
    await this.ensureDB()

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([STORE_NAME], 'readonly')
      const store = transaction.objectStore(STORE_NAME)
      const request = store.get(`privateKey_${userId}`)

      request.onsuccess = async () => {
        if (request.result) {
          const privateKey = await this.importPrivateKey(request.result)
          this.keyPair = { privateKey } // Store for later use
          resolve(privateKey)
        } else {
          resolve(null)
        }
      }
      request.onerror = () => reject(request.error)
    })
  }

  // Encrypt message for 1-on-1 chat (using recipient's public key)
  async encryptForUser (message, recipientPublicKeyBase64) {
    const recipientPublicKey = await this.importPublicKey(
      recipientPublicKeyBase64
    )

    // Encrypt message directly with RSA (for short messages)
    // For longer messages, use AES + RSA hybrid
    const encoder = new TextEncoder()
    const data = encoder.encode(message)

    if (data.length > 190) {
      // Use hybrid encryption for longer messages
      return await this.hybridEncrypt(message, recipientPublicKey)
    }

    const encrypted = await window.crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      recipientPublicKey,
      data
    )

    return btoa(String.fromCharCode(...new Uint8Array(encrypted)))
  }

  // Hybrid encryption (AES + RSA) for longer messages
  async hybridEncrypt (message, publicKey) {
    // Generate random AES key
    const aesKey = await window.crypto.subtle.generateKey(AES_ALGORITHM, true, [
      'encrypt',
      'decrypt'
    ])

    // Encrypt message with AES
    const encoder = new TextEncoder()
    const iv = window.crypto.getRandomValues(new Uint8Array(12))
    const encryptedData = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      encoder.encode(message)
    )

    // Encrypt AES key with RSA
    const exportedKey = await window.crypto.subtle.exportKey('raw', aesKey)
    const encryptedKey = await window.crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      publicKey,
      exportedKey
    )

    // Combine: [encrypted_key_length(2 bytes)][encrypted_key][iv(12 bytes)][encrypted_data]
    const result = new Uint8Array(
      2 + encryptedKey.byteLength + 12 + encryptedData.byteLength
    )

    const view = new DataView(result.buffer)
    view.setUint16(0, encryptedKey.byteLength)
    result.set(new Uint8Array(encryptedKey), 2)
    result.set(iv, 2 + encryptedKey.byteLength)
    result.set(new Uint8Array(encryptedData), 2 + encryptedKey.byteLength + 12)

    return btoa(String.fromCharCode(...result))
  }

  // Generate group key for room
  async generateGroupKey () {
    return await window.crypto.subtle.generateKey(AES_ALGORITHM, true, [
      'encrypt',
      'decrypt'
    ])
  }

  // Encrypt group key for each member
  async encryptGroupKeyForMembers (groupKey, memberPublicKeys) {
    const exported = await window.crypto.subtle.exportKey('raw', groupKey)
    const encryptedKeys = {}

    for (const [userId, publicKeyBase64] of Object.entries(memberPublicKeys)) {
      const publicKey = await this.importPublicKey(publicKeyBase64)
      const encrypted = await window.crypto.subtle.encrypt(
        { name: 'RSA-OAEP' },
        publicKey,
        exported
      )
      encryptedKeys[userId] = btoa(
        String.fromCharCode(...new Uint8Array(encrypted))
      )
    }

    return encryptedKeys
  }

  // Decrypt group key
  async decryptGroupKey (encryptedKeyBase64) {
    if (!this.keyPair?.privateKey) {
      throw new Error('Private key not loaded')
    }

    const binaryString = atob(encryptedKeyBase64)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      this.keyPair.privateKey,
      bytes
    )

    return await window.crypto.subtle.importKey(
      'raw',
      decrypted,
      AES_ALGORITHM,
      true,
      ['encrypt', 'decrypt']
    )
  }

  // Encrypt message for group
  async encryptForGroup (message, roomName) {
    const groupKey = this.groupKeys[roomName]
    if (!groupKey) {
      throw new Error('Group key not found for room')
    }

    const encoder = new TextEncoder()
    const iv = window.crypto.getRandomValues(new Uint8Array(12))

    const encrypted = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      groupKey,
      encoder.encode(message)
    )

    // Combine IV and encrypted data
    const result = new Uint8Array(12 + encrypted.byteLength)
    result.set(iv, 0)
    result.set(new Uint8Array(encrypted), 12)

    return btoa(String.fromCharCode(...result))
  }

  async decryptConentFromMessage (
    message,
    groupKey = null,
    ignoreCache = false
  ) {
    if (!groupKey) {
      groupKey = this.groupKeys[message.room.name]
      if (!groupKey) {
        console.warn('Group key not found for room')
        return '[Encrypted]'
      }
    }

    if (!ignoreCache) {
      const cached = this.messageCache.get(message)
      if (cached) {
        return cached
      }
    }

    let binaryString
    try {
      binaryString = atob(message.content)
    } catch (error) {
      console.error('Error decoding message content:', error)
      return '[Encrypted]'
    }

    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    const iv = bytes.slice(0, 12)
    const data = bytes.slice(12)

    let decryptedText = null

    // Try current key first
    try {
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        groupKey,
        data
      )

      const decoder = new TextDecoder()
      decryptedText = decoder.decode(decrypted)
    } catch (error) {
      // Current key failed, try historical keys (for messages encrypted with old keys)
      const keyHistory = this.groupKeyHistory[message.room.name] || []

      for (let i = keyHistory.length - 1; i >= 0; i--) {
        try {
          const decrypted = await window.crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            keyHistory[i],
            data
          )

          const decoder = new TextDecoder()
          console.log(`✅ Decrypted with old key (${i} rotations ago)`)
          decryptedText = decoder.decode(decrypted)
          break
        } catch (err) {
          // Try next old key
          continue
        }
      }

      if (!decryptedText) {
        console.warn('Group decryption failed with all keys:', error)
        return '[Encrypted]'
      }
    }

    // Store in cache if messageId provided
    this.messageCache.set(message, decryptedText)

    return decryptedText
  }

  // Decrypt group message
  async decryptGroupMessages (messages, ignoreCache = false) {
    if (!messages.length) {
      return []
    }
    // assume all messages are from the same room
    const groupKey = this.groupKeys[messages[0].room.name]
    if (!groupKey) {
      console.error('Group key not found for room:', messages[0].room.name)
      return messages.map(message => {
        if (message.message_type !== 'text') return message
        return { ...message, content: '[Encrypted]' }
      })
    }

    return await Promise.all(
      messages.map(async message => {
        if (!['text', 'poll'].includes(message.message_type)) return message

        let decryptedContent = await this.decryptConentFromMessage(
          message,
          groupKey,
          ignoreCache
        )

        let reply_to = message.reply_to
        if (reply_to && reply_to.message_type === 'text') {
          reply_to = {
            ...reply_to,
            content: await this.decryptConentFromMessage(
              message.reply_to,
              groupKey,
              ignoreCache
            )
          }
        }

        return { ...message, content: decryptedContent, reply_to }
      })
    )
  }
  async decryptGroupMessage (message, ignoreCache = false) {
    return (await this.decryptGroupMessages([message], ignoreCache))[0]
  }

  // Export keys as encrypted backup
  async exportKeysBackup (password) {
    if (!this.keyPair?.privateKey) {
      throw new Error('No keys to backup')
    }

    // Export private key
    const privateKeyJwk = await this.exportPrivateKey(this.keyPair.privateKey)

    // Export all group keys
    const groupKeysExport = {}
    for (const [roomName, key] of Object.entries(this.groupKeys)) {
      const exported = await window.crypto.subtle.exportKey('raw', key)
      groupKeysExport[roomName] = btoa(
        String.fromCharCode(...new Uint8Array(exported))
      )
    }

    // Export all key histories
    const groupKeyHistoryExport = {}
    for (const [roomName, history] of Object.entries(this.groupKeyHistory)) {
      if (history.length > 0) {
        groupKeyHistoryExport[roomName] = await Promise.all(
          history.map(async key => {
            const exported = await window.crypto.subtle.exportKey('raw', key)
            return btoa(String.fromCharCode(...new Uint8Array(exported)))
          })
        )
      }
    }

    const backup = {
      version: 2, // Bump version to indicate history support
      privateKey: privateKeyJwk,
      groupKeys: groupKeysExport,
      groupKeyHistory: groupKeyHistoryExport,
      timestamp: new Date().toISOString()
    }

    // Encrypt backup with password
    const encoder = new TextEncoder()
    const data = encoder.encode(JSON.stringify(backup))

    // Generate salt FIRST
    const salt = window.crypto.getRandomValues(new Uint8Array(16))

    // Derive key from password using the salt
    const passwordKey = await this.deriveKeyFromPassword(password, salt)

    // Encrypt
    const iv = window.crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      passwordKey,
      data
    )

    const result = new Uint8Array(16 + 12 + encrypted.byteLength)
    result.set(salt, 0)
    result.set(iv, 16)
    result.set(new Uint8Array(encrypted), 28)

    return btoa(String.fromCharCode(...result))
  }

  // Derive encryption key from password
  async deriveKeyFromPassword (password, salt = null) {
    const encoder = new TextEncoder()

    if (!salt) {
      salt = window.crypto.getRandomValues(new Uint8Array(16))
    }

    const passwordKey = await window.crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits', 'deriveKey']
    )

    return await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: 100000,
        hash: 'SHA-256'
      },
      passwordKey,
      AES_ALGORITHM,
      false,
      ['encrypt', 'decrypt']
    )
  }

  // Import keys from backup
  async importKeysBackup (backupString, password, userId) {
    const binaryString = atob(backupString)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    // Extract salt, iv, and encrypted data
    const salt = bytes.slice(0, 16)
    const iv = bytes.slice(16, 28)
    const encryptedData = bytes.slice(28)

    // Derive key from password
    const passwordKey = await window.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits', 'deriveKey']
    )

    const derivedKey = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: 100000,
        hash: 'SHA-256'
      },
      passwordKey,
      AES_ALGORITHM,
      false,
      ['decrypt']
    )

    // Decrypt
    try {
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        derivedKey,
        encryptedData
      )

      const decoder = new TextDecoder()
      const backup = JSON.parse(decoder.decode(decrypted))

      // Import private key
      const privateKey = await this.importPrivateKey(backup.privateKey)
      this.keyPair = { privateKey }

      // Save to IndexedDB
      await this.savePrivateKey(userId)

      // Import group keys
      for (const [roomName, keyBase64] of Object.entries(backup.groupKeys)) {
        const binaryString = atob(keyBase64)
        const keyBytes = new Uint8Array(binaryString.length)
        for (let i = 0; i < binaryString.length; i++) {
          keyBytes[i] = binaryString.charCodeAt(i)
        }

        const groupKey = await window.crypto.subtle.importKey(
          'raw',
          keyBytes,
          AES_ALGORITHM,
          true,
          ['encrypt', 'decrypt']
        )
        this.groupKeys[roomName] = groupKey
        await this.saveGroupKey(roomName, groupKey)
      }

      // Import group key histories (version 2+)
      if (backup.version >= 2 && backup.groupKeyHistory) {
        for (const [roomName, historyBase64Array] of Object.entries(
          backup.groupKeyHistory
        )) {
          const history = await Promise.all(
            historyBase64Array.map(async keyBase64 => {
              const binaryString = atob(keyBase64)
              const keyBytes = new Uint8Array(binaryString.length)
              for (let i = 0; i < binaryString.length; i++) {
                keyBytes[i] = binaryString.charCodeAt(i)
              }

              return await window.crypto.subtle.importKey(
                'raw',
                keyBytes,
                AES_ALGORITHM,
                true,
                ['encrypt', 'decrypt']
              )
            })
          )
          this.groupKeyHistory[roomName] = history
          await this.saveGroupKeyHistory(roomName)
        }
      }

      return { success: true, roomCount: Object.keys(backup.groupKeys).length }
    } catch (error) {
      throw new Error('Invalid password or corrupted backup')
    }
  }

  // Rotate group key (save old key to history)
  async rotateGroupKey (roomName, newKey) {
    // Save current key to history if it exists
    if (this.groupKeys[roomName]) {
      if (!this.groupKeyHistory[roomName]) {
        this.groupKeyHistory[roomName] = []
      }
      this.groupKeyHistory[roomName].push(this.groupKeys[roomName])
      console.log(`🔄 Saved old key to history for ${roomName}`)
    }

    // Set new key as current
    this.groupKeys[roomName] = newKey
    await this.saveGroupKey(roomName, newKey)

    // IMPORTANT: Persist key history to IndexedDB
    await this.saveGroupKeyHistory(roomName)
  }

  // Auto-save group keys to IndexedDB
  async saveGroupKey (roomName, key) {
    await this.ensureDB()

    const exported = await window.crypto.subtle.exportKey('raw', key)
    const base64 = btoa(String.fromCharCode(...new Uint8Array(exported)))

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([STORE_NAME], 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      const request = store.put(base64, `groupKey_${roomName}`)

      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  }

  // Save group key history to IndexedDB
  async saveGroupKeyHistory (roomName) {
    await this.ensureDB()

    const history = this.groupKeyHistory[roomName] || []
    if (history.length === 0) return // Nothing to save

    // Export all history keys to base64
    const exportedHistory = await Promise.all(
      history.map(async key => {
        const exported = await window.crypto.subtle.exportKey('raw', key)
        return btoa(String.fromCharCode(...new Uint8Array(exported)))
      })
    )

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([STORE_NAME], 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      // Store as JSON array
      const request = store.put(
        JSON.stringify(exportedHistory),
        `groupKeyHistory_${roomName}`
      )

      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  }

  // Load group key history from IndexedDB
  async loadGroupKeyHistory (roomName) {
    await this.ensureDB()

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([STORE_NAME], 'readonly')
      const store = transaction.objectStore(STORE_NAME)
      const request = store.get(`groupKeyHistory_${roomName}`)

      request.onsuccess = async () => {
        if (!request.result) {
          resolve([])
          return
        }

        try {
          const exportedHistory = JSON.parse(request.result)

          // Import all keys
          const history = await Promise.all(
            exportedHistory.map(async keyBase64 => {
              const binaryString = atob(keyBase64)
              const bytes = new Uint8Array(binaryString.length)
              for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i)
              }

              return await window.crypto.subtle.importKey(
                'raw',
                bytes,
                AES_ALGORITHM,
                true,
                ['encrypt', 'decrypt']
              )
            })
          )

          resolve(history)
        } catch (err) {
          console.error('Failed to load key history:', err)
          resolve([])
        }
      }

      request.onerror = () => {
        console.error('IndexedDB error loading key history')
        resolve([])
      }
    })
  }

  // Load all group keys from IndexedDB
  async loadAllGroupKeys () {
    await this.ensureDB()

    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([STORE_NAME], 'readonly')
      const store = transaction.objectStore(STORE_NAME)
      const request = store.openCursor()

      const groupKeys = {}
      const roomsToLoadHistory = []

      request.onsuccess = async event => {
        const cursor = event.target.result
        if (cursor) {
          const key = cursor.key
          if (key.startsWith('groupKey_')) {
            const roomName = key.replace('groupKey_', '')
            const keyBase64 = cursor.value

            // Import key
            const binaryString = atob(keyBase64)
            const bytes = new Uint8Array(binaryString.length)
            for (let i = 0; i < binaryString.length; i++) {
              bytes[i] = binaryString.charCodeAt(i)
            }

            const groupKey = await window.crypto.subtle.importKey(
              'raw',
              bytes,
              AES_ALGORITHM,
              true,
              ['encrypt', 'decrypt']
            )

            groupKeys[roomName] = groupKey
            roomsToLoadHistory.push(roomName)
          }
          cursor.continue()
        } else {
          // After loading all keys, load their histories
          Promise.all(
            roomsToLoadHistory.map(async roomName => {
              const history = await this.loadGroupKeyHistory(roomName)
              this.groupKeyHistory[roomName] = history
              if (history.length > 0) {
                console.debug(
                  `📜 Loaded ${history.length} historical keys for ${roomName}`
                )
              }
            })
          )
            .then(() => resolve(groupKeys))
            .catch(reject)
        }
      }

      request.onerror = () => reject(request.error)
    })
  }

  // Check if keys exist
  async hasKeys (userId) {
    const privateKey = await this.loadPrivateKey(userId)
    return !!privateKey
  }

  // Encrypt blob (voice memo, image, video) for group
  async encryptBlob (blob, roomName) {
    const groupKey = this.groupKeys[roomName]
    if (!groupKey) {
      throw new Error('Group key not found for room')
    }

    // Read blob as ArrayBuffer
    const arrayBuffer = await blob.arrayBuffer()

    // Generate IV
    const iv = window.crypto.getRandomValues(new Uint8Array(12))

    // Encrypt with AES-GCM
    const encrypted = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      groupKey,
      arrayBuffer
    )

    // Combine IV and encrypted data
    const result = new Uint8Array(12 + encrypted.byteLength)
    result.set(iv, 0)
    result.set(new Uint8Array(encrypted), 12)

    // Return as Blob with original type
    return new Blob([result], { type: blob.type })
  }

  // Decrypt blob (voice memo, image, video) from group
  async decryptBlob (
    encryptedBlob,
    roomName,
    originalType = 'application/octet-stream'
  ) {
    const groupKey = this.groupKeys[roomName]
    if (!groupKey) {
      throw new Error('Group key not found for room')
    }

    // Read blob as ArrayBuffer
    const arrayBuffer = await encryptedBlob.arrayBuffer()
    const bytes = new Uint8Array(arrayBuffer)

    // Extract IV and encrypted data
    const iv = bytes.slice(0, 12)
    const data = bytes.slice(12)

    try {
      // Decrypt with AES-GCM
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        groupKey,
        data
      )

      // Return as Blob with original type
      return new Blob([decrypted], { type: originalType })
    } catch (error) {
      console.error('Blob decryption failed:', error)
      throw new Error('Failed to decrypt media file')
    }
  }

  // ========== KEY RECOVERY WITH 24-WORD PHRASE ==========

  // Generate a 24-word BIP39 recovery phrase
  generateRecoveryPhrase () {
    const entropy = new Uint8Array(32) // 256 bits = 24 words
    window.crypto.getRandomValues(entropy)

    // Convert entropy to word indices (11 bits per word for BIP39)
    const words = []
    const bits = Array.from(entropy)
      .map(byte => byte.toString(2).padStart(8, '0'))
      .join('')

    for (let i = 0; i < 24; i++) {
      const startBit = i * 11
      const endBit = startBit + 11
      const wordBits = bits.slice(startBit, endBit)
      const wordIndex = parseInt(wordBits, 2)
      words.push(BIP39_WORDLIST[wordIndex % 2048])
    }

    return words.join(' ')
  }

  // Derive master key from 24-word recovery phrase
  async deriveMasterKeyFromPhrase (phrase) {
    const encoder = new TextEncoder()
    const phraseData = encoder.encode(phrase.trim().toLowerCase())

    // Use PBKDF2 with 600,000 iterations (OWASP 2023 recommendation)
    const salt = encoder.encode('ChatAppE2EE-MasterKey-v1') // Fixed salt for consistency

    const baseKey = await window.crypto.subtle.importKey(
      'raw',
      phraseData,
      'PBKDF2',
      false,
      ['deriveKey']
    )

    const masterKey = await window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: 600000,
        hash: 'SHA-256'
      },
      baseKey,
      AES_ALGORITHM,
      false, // Master key doesn't need to be extractable
      ['encrypt', 'decrypt']
    )

    return masterKey
  }

  // Encrypt private key with master key (for cloud backup)
  async encryptPrivateKeyWithMasterKey (privateKey, masterKey) {
    // Export private key as JWK
    const privateKeyJwk = await this.exportPrivateKey(privateKey)

    // Encrypt the JWK
    const encoder = new TextEncoder()
    const data = encoder.encode(JSON.stringify(privateKeyJwk))

    const iv = window.crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      masterKey,
      data
    )

    // Combine IV + encrypted data
    const result = new Uint8Array(12 + encrypted.byteLength)
    result.set(iv, 0)
    result.set(new Uint8Array(encrypted), 12)

    return btoa(String.fromCharCode(...result))
  }

  // Decrypt private key with master key (from cloud backup)
  async decryptPrivateKeyWithMasterKey (encryptedPrivateKeyBase64, masterKey) {
    const binaryString = atob(encryptedPrivateKeyBase64)
    const bytes = new Uint8Array(binaryString.length)
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i)
    }

    // Extract IV and encrypted data
    const iv = bytes.slice(0, 12)
    const encryptedData = bytes.slice(12)

    // Decrypt
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      masterKey,
      encryptedData
    )

    const decoder = new TextDecoder()
    const privateKeyJwk = JSON.parse(decoder.decode(decrypted))

    // Import the private key
    return await this.importPrivateKey(privateKeyJwk)
  }

  // Validate recovery phrase format (24 words from BIP39 wordlist)
  validateRecoveryPhrase (phrase) {
    const words = phrase.trim().toLowerCase().split(/\s+/)

    if (words.length !== 24) {
      return { valid: false, error: 'Recovery phrase must be exactly 24 words' }
    }

    const invalidWords = words.filter(word => !BIP39_WORDLIST.includes(word))
    if (invalidWords.length > 0) {
      return {
        valid: false,
        error: `Invalid words: ${invalidWords.join(', ')}`
      }
    }

    return { valid: true }
  }

  // Clear decrypted message cache (useful on logout or when switching accounts)
  clearMessageCache () {
    console.log('♻️ Clearing message cache')
    this.messageCache.clear()
  }
}

export default new CryptoService()
