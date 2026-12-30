import { messageAlert } from './notifications'

const message = { sender_id: 4, message_type: 'text', content: 'secret', username: 'private' }
const room = { id: 7, name: 'private room', notifications_muted: false }

it('keeps the notification generic and groups alerts by room', () => {
  expect(messageAlert(message, room, 1, 'available', true)).toEqual({
    id: 7, title: 'Spindley', body: 'New message', channelId: 'messages',
    autoCancel: true, smallIcon: 'spindley', extra: { roomId: 7, userId: 1 }
  })
  expect(messageAlert(message, room, 1, 'available', false).channelId).toBe('messages_quiet')
})

it('suppresses unknown rooms, muted rooms, own messages, quiet statuses and system events', () => {
  expect(messageAlert(message, null, 1)).toBeUndefined()
  expect(messageAlert(message, { ...room, notifications_muted: true }, 1)).toBeUndefined()
  expect(messageAlert(message, room, 4)).toBeUndefined()
  for (const status of ['focus', 'dnd']) expect(messageAlert(message, room, 1, status)).toBeUndefined()
  expect(messageAlert({ ...message, message_type: 'system.call_ended' }, room, 1)).toBeUndefined()
})
