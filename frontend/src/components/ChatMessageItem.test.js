import { act, fireEvent, render, screen } from '@testing-library/react'
import ChatMessageItem from './ChatMessageItem'

vi.mock('../utils/notifications', () => ({ android: true }))

test('holding a message in the Android app opens its actions, scrolling does not', () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  const msg = { id: 1, sender_id: 2, sender_username: 'bob', message_type: 'text', content: 'Hello', timestamp: new Date().toISOString(), room: { name: 'x' } }
  render(<ChatMessageItem msg={msg} index={0} messages={[msg]} currentRoomData={{ member_count: 2 }} allUsers={[]} userId={1} username='alice' onReply={() => {}} />)
  const message = screen.getByText('Hello')
  const touches = [{ clientX: 100, clientY: 100 }]

  fireEvent.touchStart(message, { touches })
  fireEvent.touchMove(message, { touches: [{ clientX: 100, clientY: 130 }] })
  act(() => vi.advanceTimersByTime(600))
  expect(screen.queryByText('Reply')).toBeNull()
  fireEvent.touchEnd(message)

  fireEvent.touchStart(message, { touches })
  act(() => vi.advanceTimersByTime(600))
  screen.getByText('Reply')
  // Letting go is not also a tap, which would close them again
  expect(fireEvent.touchEnd(message)).toBe(false)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
