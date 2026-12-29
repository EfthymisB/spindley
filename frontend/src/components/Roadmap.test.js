import { fireEvent, render, screen } from '@testing-library/react'
import Roadmap from './Roadmap'

afterEach(() => vi.unstubAllGlobals())

test('filters by text and type, and links the issue', async () => {
  const data = {
    roadmap: [
      { date: 'Jan 2 2026', items: [
        { feature: '**Star** messages', completed: true, issue: 50 }, { feature: 'Polls', completed: true }
      ] },
      { date: 'Jan 1 2026', bugfixes: [{ bug: 'Star icon', fixed: true }] }
    ],
    wishlist: ['Star people'], bugs: ['Open bug']
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(data))))
  render(<Roadmap />)
  fireEvent.click(screen.getByTitle('View Roadmap'))
  expect(await screen.findByRole('link', { name: 'Issue #50' }))
    .toHaveAttribute('href', 'https://github.com/EfthymisB/spindley/issues/50')
  const shown = () => screen.queryAllByRole('row').slice(1).map(row => row.cells[0].textContent.trim())
  const search = text => fireEvent.change(screen.getByLabelText('Search the roadmap'), { target: { value: text } })

  search('messages STAR')
  expect(shown()).toEqual(['Jan 2 2026', 'Star messagesIssue #50'])
  search('#50')
  expect(shown()).toHaveLength(2)
  search('star')
  fireEvent.click(screen.getByLabelText('Bugs'))
  expect(shown()).toEqual(['Jan 1 2026', 'Star icon'])
  fireEvent.click(screen.getByLabelText('Features'))
  expect(shown()).toEqual(['Jan 2 2026', 'Star messagesIssue #50', 'Wish list', 'Star people'])
  search('nothing like this')
  expect(screen.getByText('Nothing found.')).toBeInTheDocument()
})

test('orders changes across years and times, keeping undated sections last', async () => {
  const data = {
    roadmap: [
      { date: 'Dec 31 2025', items: [{ feature: 'Last year', time: '23:59', completed: true }] },
      { date: 'Jan 2 2026', items: [
        { feature: 'No time', completed: true },
        { feature: 'Morning', time: '08:00', completed: true },
        { feature: 'Evening', time: '19:30', completed: true }
      ], bugfixes: [{ bug: 'Midday fix', time: '12:00', fixed: true }] },
      { date: 'Jan 11 2026', items: [{ feature: 'Newest', completed: true }] }
    ],
    wishlist: ['Future'], bugs: ['Open bug']
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(data))))
  render(<Roadmap />)
  fireEvent.click(screen.getByTitle('View Roadmap'))
  const rows = await screen.findAllByRole('row')
  expect(rows.slice(1).map(row => row.cells[0].textContent.trim())).toEqual([
    'Jan 11 2026', 'Newest', 'Jan 2 2026', 'Evening', 'Midday fix', 'Morning', 'No time',
    'Dec 31 2025', 'Last year', 'Wish list', 'Future', 'Bugs', 'Open bug'
  ])
})
