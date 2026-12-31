import { Capacitor, registerPlugin } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { messagesAreSilent } from './people'

export const android = Capacitor.getPlatform() === 'android'
export const firebase = android && import.meta.env.FCM_CONFIGURED
export const preference = id => (firebase ? 'spindley.push.' : 'spindley.notifications.') + id

const previews = registerPlugin('MessagePreviews')

// What the phone needs to open the previews in notifications while the app is closed
export async function syncPreviews (rooms, currentRoom, exportKey) {
  await previews.sync({
    rooms: await Promise.all(rooms.filter(room => room.push_key).map(async room => ({
      route: room.push_route,
      name: room.name,
      seal: room.push_key,
      key: await exportKey(room.name),
      unread: room.name === currentRoom ? 0 : room.unread_count
    })))
  })
}

export const clearPreviews = async () => { if (firebase) await previews.clear() }

export async function enableAlerts () {
  const { display } = await LocalNotifications.requestPermissions()
  if (display !== 'granted') throw new Error('Allow notifications in Android settings.')
  for (const quiet of [false, true]) {
    await LocalNotifications.createChannel({
      id: quiet ? 'messages_quiet' : 'messages',
      name: quiet ? 'Silent messages' : 'Messages',
      importance: quiet ? 2 : 4, visibility: 0
    })
  }
}

export function messageAlert (message, room, userId, status, sound) {
  if (!room || room.notifications_muted || messagesAreSilent(status) ||
      message.sender_id === userId || message.message_type?.startsWith('system.')) return
  return {
    id: room.id,
    title: 'Spindley',
    body: 'New message',
    channelId: sound ? 'messages' : 'messages_quiet',
    smallIcon: 'spindley',
    autoCancel: true,
    extra: { roomId: room.id, userId }
  }
}

export async function notifyMessage (...args) {
  const alert = messageAlert(...args)
  if (alert) await LocalNotifications.schedule({ notifications: [alert] })
}
