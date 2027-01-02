import { act, render, screen } from '@testing-library/react'
import { Ago } from './RoomItem'

test('the time of a chat counts on by itself', () => {
  vi.useFakeTimers()
  render(<Ago time={new Date().toISOString()} />)
  screen.getByText('Just now')
  act(() => vi.advanceTimersByTime(5 * 60000))
  screen.getByText('5m')
  vi.useRealTimers()
})
