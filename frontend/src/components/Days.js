import './Days.css'
import Utils from './Utils'

// The rows of each day, below a date that stays at the top while scrolling through them
function Days ({ entries, children }) {
  const days = []
  entries.forEach((entry, index) => {
    const date = new Date(entry.msg.timestamp)
    const key = date.toDateString()
    // Only forward, in case the clock of this device is behind
    if (!days.length || (key !== days.at(-1).key && date > days.at(-1).date)) days.push({ key, date, rows: [] })
    days.at(-1).rows.push(children(entry, index))
  })
  return days.map(({ key, date, rows }) => (
    <section key={key} className='message-day'>
      <span className='message-day-label'>{Utils.formatDay(date)}</span>
      {rows}
    </section>
  ))
}

export default Days
