import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import DOMPurify from 'dompurify'
import EmojiConvertor from 'emoji-js'

// Extract URLs from text
export const extractUrls = (text) => {
  if (!text) return []

  // Regex to match URLs (http, https, www)
  // Stops at common markdown/punctuation characters
  const urlRegex = /(https?:\/\/[^\s<>\[\]()]+)|(www\.[^\s<>\[\]()]+)/gi
  const matches = text.match(urlRegex)

  if (!matches) return []

  // Normalize URLs and clean up trailing punctuation
  return matches.map(url => {
    // Remove trailing punctuation that's not part of the URL
    url = url.replace(/[.,!?;:)\]]+$/, '')

    if (url.startsWith('www.')) {
      return 'https://' + url
    }
    return url
  }).filter((url, index, self) => {
    // Remove duplicates
    return self.indexOf(url) === index
  })
}

const emoji = new EmojiConvertor()
emoji.replace_mode = 'unified' // output Unicode emojis
emoji.allow_native = true // keep native emojis
emoji.use_emoticons = true // :) <3 :D

export const parseMentions = (text, users) => {
  if (!text) return { text, mentionedUserIds: [] }

  const mentionedUserIds = []
  const mentionRegex = /@(\w+)/g

  let match
  while ((match = mentionRegex.exec(text)) !== null) {
    const username = match[1]
    const user = users.find(u => u.username === username)
    if (user) {
      mentionedUserIds.push(user.id)
    }
  }

  return { text, mentionedUserIds }
}

function LinkRenderer (props) {
  return (
    <a href={props.href} target='_blank' rel='noreferrer'>
      {props.children}
    </a>
  )
}

export function ProcessContent ({ content, currentUser, mentionedUsers = [] }) {
  const parseEmojis = text => {
    return emoji.replace_emoticons(emoji.replace_colons(text))
  }

  let parsedContext = DOMPurify.sanitize(parseEmojis(content))
  mentionedUsers.forEach(user => {
    const regex = new RegExp(`@${user}`, 'g')
    const className = `mention ${user === currentUser ? 'mention-me' : ''}`
    parsedContext = parsedContext.replace(
      regex,
      `<span class="${className}">${user}</span>`
    )
  })
  return (
    <ReactMarkdown
      components={{ a: LinkRenderer }}
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeRaw]} // This allows HTML tags
    >
      {parsedContext}
    </ReactMarkdown>
  )
}

export default ProcessContent
