import { registerPlugin } from '@capacitor/core'

const native = registerPlugin('SaveFile')
const PART = 1024 * 1024

export const toBase64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result.split(',')[1])
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

// Android asks where to save. False when the person cancels
export async function saveFile (blob, name) {
  const { chosen } = await native.create({ name, type: blob.type || 'application/octet-stream' })
  if (!chosen) return false
  try {
    for (let at = 0; at < blob.size; at += PART) {
      await native.write({ data: await toBase64(blob.slice(at, at + PART)) })
    }
    await native.finish()
    return true
  } catch (error) {
    await native.cancel()
    throw error
  }
}
