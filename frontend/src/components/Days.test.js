import { render } from '@testing-library/react'
import Days from './Days'
import Utils from './Utils'

test('names the last days, then shows the date', () => {
  const monday = new Date(2026, 0, 5, 0, 5)
  const shown = [0, 1, 2, 3, 4, 5, 6, 7].map(ago => Utils.formatDay(new Date(2026, 0, 5 - ago, 23, 55), monday))
  expect(shown).toEqual(['Today', 'Yesterday', 'Saturday', 'Friday', 'Thursday', 'Wednesday', 'Tuesday', '12-29-2025'])
})

test('shows each day once, above its messages', () => {
  const entries = [[3, 9], [3, 23], [4, 0], [3, 23], [5, 8]].map(([day, hour], id) => ({ msg: { id, timestamp: new Date(2025, 5, day, hour) } }))
  const { container } = render(<Days entries={entries}>{({ msg }, index) => <p key={msg.id}>{index}</p>}</Days>)
  expect([...container.querySelectorAll('section')].map(day => day.textContent)).toEqual(['06-03-202501', '06-04-202523', '06-05-20254'])
})
