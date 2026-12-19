import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import EmojiConvertor from 'emoji-js'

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

  const mentions = new Set(mentionedUsers)
  const highlight = children => [children].flat().map((child, index) => {
    if (typeof child !== 'string') return child
    return child.split(/(@\w+)/g).map((part, pos) => {
      if (!part.startsWith('@') || !mentions.has(part.slice(1))) return part
      const own = part.slice(1) === currentUser
      return <span key={`${index}-${pos}`} className={own ? 'mention mention-me' : 'mention'}>{part}</span>
    })
  })
  return (
    <ReactMarkdown
      skipHtml
      components={{
        a: LinkRenderer,
        img: ({ alt }) => alt || null,
        p: ({ children }) => <p>{highlight(children)}</p>
      }}
      remarkPlugins={[remarkGfm]}
    >
      {parseEmojis(content)}
    </ReactMarkdown>
  )
}

export default ProcessContent
