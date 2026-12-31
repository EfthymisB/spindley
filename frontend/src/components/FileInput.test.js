import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import FileInput from './FileInput'

vi.mock('../utils/notifications', () => ({ android: true }))

test('the Android app offers the camera, and the library after it', () => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
  const ref = createRef()
  const { container } = render(<FileInput ref={ref} accept='image/*,.pdf' onFile={() => {}} />)
  const input = container.querySelector('input')
  const opened = []
  input.click = () => opened.push([input.accept, input.getAttribute('capture')])

  for (const choice of ['Take a photo', 'Photo library']) {
    act(() => ref.current.open())
    fireEvent.click(screen.getByText(choice))
    expect(screen.queryByText(choice)).toBeNull()
  }
  // Capacitor opens the camera for exactly this type
  expect(opened).toEqual([['image/*', 'environment'], ['image/*,.pdf', null]])
})
