import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import EmojiConvertor from 'emoji-js'

const emoji = new EmojiConvertor()
emoji.replace_mode = 'unified' // output Unicode emojis
emoji.allow_native = true // keep native emojis
emoji.use_emoticons = true // :) <3 :D

// Not inside an email address
const MENTION = /(?<![\w.])@(\w+)/g
const ROOM_TAG = /^(all|here)$/i

// @all tags every member, @here the ones who are online
export const parseMentions = (text, users, members = []) => {
  const ids = [...(text ?? '').matchAll(MENTION)].flatMap(([, name]) => {
    const user = users.find(u => u.username === name)
    if (user) return [user.id]
    const tag = name.toLowerCase()
    if (tag === 'all') return members.map(m => m.id)
    if (tag === 'here') {
      return members.filter(m => users.some(u => u.id === m.id && u.is_online)).map(m => m.id)
    }
    return []
  })
  return { text, mentionedUserIds: [...new Set(ids)] }
}

function LinkRenderer (props) {
  return (
    <a href={props.href} target='_blank' rel='noreferrer'>
      {props.children}
    </a>
  )
}

export function ProcessContent ({ content, currentUser, mentionedUsers = [], taggedRoom, mentionsMe }) {
  const parseEmojis = text => {
    return emoji.replace_emoticons(emoji.replace_colons(text))
  }

  const mentions = new Set(mentionedUsers)
  const highlight = children => [children].flat().map((child, index) => {
    if (typeof child !== 'string') return child
    return child.split(/((?<![\w.])@\w+)/g).map((part, pos) => {
      const name = part.slice(1)
      const isRoomTag = taggedRoom && ROOM_TAG.test(name) && !mentions.has(name)
      if (!part.startsWith('@') || !(mentions.has(name) || isRoomTag)) return part
      const own = isRoomTag ? mentionsMe : name === currentUser
      return <span key={`${index}-${pos}`} className={own ? 'mention mention-me' : 'mention'}>{part}</span>
    })
  })
  return (
    <ReactMarkdown
      skipHtml
      components={{
        a: LinkRenderer,
        img: ({ alt }) => alt || null,
        // The stylesheet keeps the line breaks, so a markdown break would add a second one
        br: () => null,
        p: ({ children }) => <p className='message-paragraph'>{highlight(children)}</p>
      }}
      remarkPlugins={[remarkGfm]}
    >
      {parseEmojis(content)}
    </ReactMarkdown>
  )
}

export default ProcessContent
