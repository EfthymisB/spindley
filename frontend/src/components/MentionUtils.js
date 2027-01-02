import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import EmojiConvertor from 'emoji-js'
import CodeBlock from './CodeBlock'
import LongText from './LongText'
import LinkPreview, { firstLink } from './LinkPreview'
import { useName } from '../utils/people'

const emoji = new EmojiConvertor()
emoji.replace_mode = 'unified' // output Unicode emojis
emoji.allow_native = true // keep native emojis
emoji.use_emoticons = true // :) <3 :D

const withEmojis = text => emoji.replace_emoticons(emoji.replace_colons(text))

// A flag, a key like 1\uFE0F\u20E3, or a picture with its skin colour and what is joined to it, like a family
const ONE_EMOJI = /^(?:\p{RI}{2}|[\d#*]\uFE0F?\u20E3|\p{ExtPict}[\uFE0F\p{EMod}]?[\u{E0020}-\u{E007F}]*(?:\u200D\p{ExtPict}[\uFE0F\p{EMod}]?)*)$/u
export const isOneEmoji = text => ONE_EMOJI.test(withEmojis((text ?? '').trim()))

// Only in text, so that code stays as it was written
const remarkEmojis = () => function convert (node) {
  if (node.type === 'text') {
    node.value = withEmojis(node.value)
  }
  node.children?.forEach(convert)
}

const remarkPlugins = [remarkGfm, remarkEmojis]
// Guess among languages people paste. A language named in the message can be any common one.
const rehypePlugins = [[rehypeHighlight, {
  detect: true,
  subset: ['bash', 'cpp', 'css', 'diff', 'java', 'javascript', 'json', 'python', 'sql', 'xml', 'yaml']
}]]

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
  const mentions = new Set(mentionedUsers)
  const displayName = useName()
  const highlight = children => [children].flat().map((child, index) => {
    if (typeof child !== 'string') return child
    return child.split(/((?<![\w.])@\w+)/g).map((part, pos) => {
      const name = part.slice(1)
      const isRoomTag = taggedRoom && ROOM_TAG.test(name) && !mentions.has(name)
      if (!part.startsWith('@') || !(mentions.has(name) || isRoomTag)) return part
      const own = isRoomTag ? mentionsMe : name === currentUser
      return <span key={`${index}-${pos}`} className={own ? 'mention mention-me' : 'mention'}>@{isRoomTag ? name : displayName(name)}</span>
    })
  })
  const link = firstLink(content)
  const paragraph = isOneEmoji(content) ? 'message-paragraph one-emoji' : 'message-paragraph'
  return (
    <>
    <LongText>
      <ReactMarkdown
        skipHtml
        components={{
          a: LinkRenderer,
          img: ({ alt }) => alt || null,
          // The stylesheet keeps the line breaks, so a markdown break would add a second one
          br: () => null,
          pre: CodeBlock,
          p: ({ children }) => <p className={paragraph}>{highlight(children)}</p>
        }}
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
      >
        {content}
      </ReactMarkdown>
    </LongText>
    {link && <LinkPreview url={link} />}
    </>
  )
}

export default ProcessContent
