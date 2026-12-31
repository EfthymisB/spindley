import { createContext, useContext } from 'react'

export const STATUSES = [
  { id: 'available', label: 'Available', hint: 'Sounds play for messages and calls.' },
  { id: 'away', label: 'Away', hint: 'Sounds play for messages and calls.' },
  { id: 'focus', label: 'Focus time', hint: 'No message sounds. Calls still ring.' },
  { id: 'dnd', label: 'Do not disturb', hint: 'No message sounds. Calls appear without ringing.' }
]

// The server applies this, and leaves the rest out of what it sends
export const PRESENCE = [
  { id: 'everyone', label: 'Everyone', hint: 'Everyone sees your status and when you were last here.' },
  {
    id: 'shared',
    label: 'People I share a chat with',
    hint: 'People in your rooms and people you have written to. Everyone else sees you as offline.'
  },
  { id: 'nobody', label: 'Nobody', hint: 'Everyone sees you as offline.' }
]

export const statusLabel = person => person.is_online
  ? STATUSES.find(status => status.id === person.status)?.label ?? 'Online'
  : 'Offline'

export const messagesAreSilent = status => ['focus', 'dnd'].includes(status)
export const callsAreSilent = status => status === 'dnd'

// Display names by username. The username stays the identity for sign-in, tags and calls.
export const NamesContext = createContext(new Map())

export const useName = () => {
  const names = useContext(NamesContext)
  return username => names.get(username) ?? username
}
