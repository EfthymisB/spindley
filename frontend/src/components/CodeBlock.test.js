import { fireEvent, render, screen } from '@testing-library/react'
import ProcessContent from './MentionUtils'

const show = content => render(<ProcessContent content={content} />).container

test('emojis are converted in text but not in code', () => {
  const page = show('nice :) `a :) b`\n\n```\nprint("a :) :fire:")\n```')
  expect(page.querySelector('p').textContent).toBe('nice 🙂 a :) b')
  expect(page.querySelector('pre').textContent).toBe('print("a :) :fire:")\n')
})

test('snippets are highlighted with a named or a guessed language', () => {
  expect(show('```python\nx = 1\n```').querySelector('.language-python .hljs-number')).not.toBeNull()
  expect(show('```\ndef f(x):\n    return x + 1\n```').querySelector('.language-python .hljs-keyword')).not.toBeNull()
  expect(show('```nosuchlanguage\nx = 1\n```').querySelector('pre').textContent).toBe('x = 1\n')
})

test('line wrap can be turned on and off', () => {
  const page = show('```\nlong\n```')
  const button = screen.getByRole('button', { name: 'Wrap lines' })
  fireEvent.click(button)
  expect(page.querySelector('.code-block.wrap')).not.toBeNull()
  fireEvent.click(button)
  expect(page.querySelector('.code-block.wrap')).toBeNull()
})
