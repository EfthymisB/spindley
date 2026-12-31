import { render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import MentionInput from './MentionInput'

test('a field that is removed is no longer measured', () => {
  let resized
  vi.stubGlobal('ResizeObserver', class {
    constructor (callback) { resized = callback }
    observe () {}
    disconnect () {}
  })
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
  const { unmount } = render(<MentionInput value='' onChange={() => {}} users={[]} />)
  unmount()
  width.mockReturnValue(0)
  expect(() => resized()).not.toThrow()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
