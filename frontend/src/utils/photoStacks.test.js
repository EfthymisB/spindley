import { expect, test } from 'vitest'
import { stackPhotos } from './photoStacks'

const row = (id, message_type, album_id = null) => ({ id, message_type, album_id })
const shown = (messages, open = []) =>
  stackPhotos(messages, new Set(open)).map(({ msg, photos }) => photos ? photos.map(({ id }) => id) : msg.id)

test('photos sent together share a row in the place of the first', () => {
  const messages = [
    row(1, 'text'), row(2, 'image', 'a'), row(3, 'text'), row(4, 'image', 'a'), row(5, 'document', 'a'),
    row(6, 'image'), row(7, 'image'), row(8, 'image', 'b'), row(9, 'image', 'b')
  ]
  expect(shown(messages)).toEqual([1, [2, 4], 3, 5, 6, 7, [8, 9]])
  expect(shown(messages, ['a'])).toEqual([1, 2, 3, 4, 5, 6, 7, [8, 9]])
})

test('nobody can add a photo to the stack of someone else', () => {
  const messages = [1, 1, 2].map((sender_id, i) => ({ ...row(i + 1, 'image', 'a'), sender_id }))
  expect(shown(messages)).toEqual([[1, 2], 3])
})

test('deleted photos leave the stack', () => {
  const album = (...types) => types.map((type, i) => row(i + 1, type, 'a'))
  expect(shown(album('deleted', 'image', 'image'))).toEqual([[2, 3]])
  expect(shown(album('image', 'deleted', 'deleted'))).toEqual([1])
  expect(shown(album('deleted', 'deleted', 'image'))).toEqual([3])
  expect(shown(album('deleted', 'deleted'))).toEqual([1])
  expect(shown(album('image'))).toEqual([1])
})
