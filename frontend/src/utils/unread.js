// Same rule as unread_count in GET /rooms: key rotations and ended calls are not something to read
export const countsAsUnread = (message, userId) =>
  message.sender_id !== userId &&
  (!message.message_type?.startsWith('system.') || message.message_type === 'system.missed_call')
