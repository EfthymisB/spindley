import { useState } from 'react'

const isPhoto = msg => msg.message_type === 'image'
const canStack = msg => msg.album_id && (isPhoto(msg) || msg.message_type === 'deleted')

// Nobody can add a photo to the stack of someone else
const together = (a, b) => a.album_id === b.album_id && a.sender_id === b.sender_id

// One entry per row of a chat. Photos sent together share a row, in the place of the first,
// unless the stack is open. Its deleted photos only show when nothing else is left of it.
export const stackPhotos = (messages, open) => messages.flatMap(msg => {
  if (!canStack(msg)) return { msg }
  const album = messages.filter(other => together(other, msg) && canStack(other))
  const photos = album.filter(isPhoto)
  if (photos.length > 1 && open.has(msg.album_id)) return { msg, opened: msg === photos[0] ? photos.length : 0 }
  if (msg !== (photos[0] ?? album[0])) return []
  return photos.length > 1 ? { msg, photos } : { msg }
})

export const useStacks = messages => {
  const [open, setOpen] = useState(new Set())
  const entries = stackPhotos(messages, open)
  const toggleStack = id => setOpen(open => {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    return next
  })
  return { entries, rows: entries.map(({ msg }) => msg), toggleStack }
}
