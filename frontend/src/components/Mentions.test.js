import { isOneEmoji, parseMentions } from './MentionUtils'
import { searchEmojis } from '../utils/emojiSearch'

const users = [
  { id: 1, username: 'alice', is_online: true },
  { id: 2, username: 'bob', is_online: true },
  { id: 3, username: 'carol', is_online: false },
  { id: 4, username: 'outsider', is_online: true }
]
const members = [{ id: 2 }, { id: 3 }]
const tagged = text => parseMentions(text, users, members).mentionedUserIds

test('@all tags every member and @here only those online', () => {
  expect(tagged('hi @all')).toEqual([2, 3])
  expect(tagged('@Here, look')).toEqual([2])
  expect(tagged('@bob and @all')).toEqual([2, 3])
  expect(tagged('@carol')).toEqual([3])
})

test('words and email addresses are not tags', () => {
  expect(tagged('me@all.com @allow here all')).toEqual([])
  expect(parseMentions('@all', users).mentionedUserIds).toEqual([])
})

test('only a message of a single emoji shows it larger', () => {
  for (const text of ['👍', '👍🏽 ', '❤️', '👨‍👩‍👧', '🇬🇷', '1️⃣', ':heart:', ':)']) expect(isOneEmoji(text), text).toBe(true)
  for (const text of ['', undefined, '5', 'a', '👍👍', '🇬🇷🇮🇹', '👍 ok']) expect(isOneEmoji(text), text).toBe(false)
})

test('emojis are found by name first, then by description', () => {
  expect(searchEmojis('ey').map(e => e.native)).toContain('👀')
  expect(searchEmojis('eyes')[0].native).toBe('👀')
  expect(searchEmojis('thumbsup')[0].native).toBe('👍')
  expect(searchEmojis('zzzz')).toEqual([])
})
