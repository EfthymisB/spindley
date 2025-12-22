import EmojiConvertor from 'emoji-js'

const emoji = new EmojiConvertor()

// configuration
emoji.replace_mode = 'unified' // output Unicode emojis
emoji.allow_native = true // keep native emojis
emoji.use_emoticons = true // :) <3 :D

export function parseEmojis (text) {
  return emoji.replace_emoticons(emoji.replace_colons(text))
}

function formatDate (date) {
  const now = new Date()
  const isToday = date.toDateString() === now.toDateString()
  const isSameWeek =
    (now - date) / (1000 * 60 * 60 * 24) < 7 &&
    date.getFullYear() === now.getFullYear()
  const isSameYear = date.getFullYear() === now.getFullYear()

  const formatTime = d =>
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  const formatDateParts = d => ({
    day: d.getDate().toString().padStart(2, '0'),
    month: (d.getMonth() + 1).toString().padStart(2, '0'),
    year: d.getFullYear(),
    weekday: d.toLocaleString('en-US', { weekday: 'short' })
  })

  const { day, month, year, weekday } = formatDateParts(date)

  if (isToday) {
    return formatTime(date) // "hh:mm"
  } else if (isSameWeek) {
    return `${weekday} ${formatTime(date)}` // "ddd hh:mm"
  } else if (isSameYear) {
    return `${day}-${month} ${formatTime(date)}` // "DD-MM hh:mm"
  } else {
    return `${day}-${month}-${year} ${formatTime(date)}` // "DD-MM-YYYY hh:mm"
  }
}

export const formatTimestamp = isoString => {
  if (!isoString) return ''

  const date = new Date(isoString)
  const now = new Date()
  const diffMs = now - date
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m`
  if (diffHours < 24) return `${diffHours}h`
  if (diffDays < 7) return `${diffDays}d`

  // More than a week, show date
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default formatDate
