import { fireEvent, render, screen } from '@testing-library/react'
import LongText from './LongText'

const show = height => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height)
  return render(<LongText>text</LongText>).container.querySelector('.long-text')
}

test('only long text is collapsed, and can be opened and closed again', () => {
  expect(show(400).className).toBe('long-text')
  expect(screen.queryByRole('button')).toBeNull()

  const text = show(401)
  expect(text.className).toBe('long-text collapsed')
  fireEvent.click(screen.getByText('Read more'))
  expect(text.className).toBe('long-text')
  fireEvent.click(screen.getByText('Read less'))
  expect(text.className).toBe('long-text collapsed')
})
