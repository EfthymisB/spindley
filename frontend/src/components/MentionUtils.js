// Parse message for mentions
export const parseMentions = (text, users) => {
  if (!text) return { text, mentionedUserIds: [] }

  const mentionedUserIds = []
  const mentionRegex = /@(\w+)/g

  let match
  while ((match = mentionRegex.exec(text)) !== null) {
    const username = match[1]
    const user = users.find(
      u => u.username.toLowerCase() === username.toLowerCase()
    )
    if (user) {
      mentionedUserIds.push(user.id)
    }
  }

  return { text, mentionedUserIds }
}

// Highlight mentions in text
export const highlightMentions = (text, currentUserId, mentionedUserIds) => {
  if (!text) return text

  const isMentioned = mentionedUserIds.includes(currentUserId)

  return text.replace(/@(\w+)/g, match => {
    const className = isMentioned ? 'mention mention-me' : 'mention'
    return `<span class="${className}">${match}</span>`
  })
}
