import { createContext, useContext } from 'react'

export const STATUSES = [
  { id: 'available', label: 'Available', hint: 'Sounds play for messages and calls.' },
  { id: 'away', label: 'Away', hint: 'Sounds play for messages and calls.' },
  { id: 'focus', label: 'Focus time', hint: 'No message sounds. Calls still ring.' },
  { id: 'dnd', label: 'Do not disturb', hint: 'No message sounds. Calls appear without ringing.' }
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
