import { useEffect, useState } from 'react'
import { getFullMediaUrl } from '../config'
import cryptoService from '../services/crypto'
import { fetchAttachment } from '../services/api'
import { android } from './notifications'
import { saveFile } from './saveFile'

// Files in use on screen, so the chat and the image viewer share one copy
const files = new Map()

const load = async (url, roomName, type) => {
  const response = await fetchAttachment(getFullMediaUrl(url))
  const blob = await cryptoService.decryptBlob(await response.blob(), roomName, type)
  return { blob, url: URL.createObjectURL(blob) }
}

// { blob, url } of an uploaded file once it is decrypted. Links to other sites are left alone.
export const useDecryptedFile = (url, roomName, type) => {
  const [file, setFile] = useState(null)

  useEffect(() => {
    setFile(null)
    if (!url || !roomName || /^https?:/.test(url)) return
    if (!files.has(url)) files.set(url, { users: 0, loading: load(url, roomName, type) })
    const entry = files.get(url)
    entry.users++
    let active = true
    entry.loading
      .then(loaded => active && setFile(loaded))
      .catch(err => console.error('Failed to decrypt media:', err))
    return () => {
      active = false
      if (--entry.users > 0) return
      files.delete(url)
      entry.loading.then(loaded => URL.revokeObjectURL(loaded.url)).catch(() => {})
    }
  }, [url, roomName, type])

  return file
}

// False when it was not saved
export const downloadFile = async (url, filename) => {
  if (/^https?:/.test(url)) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  if (android) {
    try {
      return await saveFile(await (await fetch(url)).blob(), filename || 'download')
    } catch (error) {
      console.error('Failed to save file:', error)
      alert('Could not save the file. Please try again.')
      return false
    }
  }
  const link = document.createElement('a')
  link.href = url
  link.download = filename || 'download'
  document.body.appendChild(link)
  link.click()
  link.remove()
}
