// Web Crypto runs outside IDB transactions. Commit only if a legacy record
// hasn't changed while we were encrypting it in another tab.
const encoder = new TextEncoder()
const deviceKey = 'deviceWrappingKey'
const ready = new WeakMap()

function transaction (db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('keys', mode)
    const result = action(tx.objectStore('keys'))
    tx.oncomplete = () => resolve(result?.result)
    tx.onabort = () => reject(tx.error)
  })
}

async function wrap (key, name, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
    key, encoder.encode(JSON.stringify(value))
  )
  return { version: 1, iv, ciphertext }
}

async function initialize (db) {
  const candidate = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  )
  const key = await transaction(db, 'readwrite', store => {
    const request = store.get(deviceKey)
    request.onsuccess = () => {
      if (!request.result) store.add(candidate, deviceKey)
    }
    return request
  }) || candidate
  const names = await transaction(db, 'readonly', store => store.getAllKeys())
  for (const name of names) {
    if (name === deviceKey) continue
    const old = await transaction(db, 'readonly', store => store.get(name))
    if (old === undefined || old?.version === 1) continue
    const sealed = await wrap(key, name, old)
    await transaction(db, 'readwrite', store => {
      const check = store.get(name)
      check.onsuccess = () => {
        if (JSON.stringify(check.result) === JSON.stringify(old)) store.put(sealed, name)
      }
    })
  }
  return key
}

export function openVault (db) {
  if (!ready.has(db)) ready.set(db, initialize(db))
  return ready.get(db)
}

export async function saveSecret (db, name, value) {
  const sealed = await wrap(await openVault(db), name, value)
  await transaction(db, 'readwrite', store => store.put(sealed, name))
}

export async function readSecret (db, name) {
  const key = await openVault(db)
  const record = await transaction(db, 'readonly', store => store.get(name))
  if (record === undefined) return null
  if (record.version !== 1) throw new Error('Unexpected device key format')
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: record.iv, additionalData: encoder.encode(name) },
    key, record.ciphertext
  )
  return JSON.parse(new TextDecoder().decode(bytes))
}
