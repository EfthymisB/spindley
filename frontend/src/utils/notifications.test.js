import { messageAlert, syncPreviews } from './notifications'

const { sync } = vi.hoisted(() => ({ sync: vi.fn() }))
vi.mock('@capacitor/core', async original => ({ ...await original(), registerPlugin: () => ({ sync }) }))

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

it('gives the phone the keys of every room, and counts the open room as read', async () => {
  const listed = [
    { name: 'open', push_route: 'r1', push_key: 's1', unread_count: 2 },
    { name: 'other', push_route: 'r2', push_key: 's2', unread_count: 3 },
    { name: 'before the server update', unread_count: 1 }
  ]
  await syncPreviews(listed, 'open', async name => name === 'open' ? 'key' : null)
  expect(sync).toHaveBeenCalledWith({ rooms: [
    { route: 'r1', name: 'open', seal: 's1', key: 'key', unread: 0 },
    { route: 'r2', name: 'other', seal: 's2', key: null, unread: 3 }
  ] })
})
