import { useEffect, useState } from 'react'
import { Dialog } from './Feedback'
import { getAppStats } from '../services/api'
import fileHelpers from '../utils/fileHelpers'
import './AppStats.css'

const TYPES = {
  text: 'Text', image: 'Photos', video: 'Videos', document: 'Documents',
  voice_memo: 'Voice memos', gif: 'GIFs', poll: 'Polls'
}

const size = bytes => bytes ? fileHelpers.formatFileSize(bytes) : '0 KB'

function Section ({ title, rows }) {
  return (
    <section>
      <h3>{title}</h3>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>
        ))}
      </dl>
    </section>
  )
}

function AppStats ({ onClose }) {
  const [stats, setStats] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    getAppStats().then(({ data }) => setStats(data)).catch(() => setError('Could not load the statistics.'))
  }, [])

  return (
    <Dialog title='App statistics' onClose={onClose}>
      {error && <div role='alert'>{error}</div>}
      {!stats && !error && <p role='status'>Loading...</p>}
      {stats && (
        <div className='app-stats'>
          <Section title='People' rows={[
            ['Total', stats.users.total],
            ['Online now', stats.users.online],
            ['Active in the last 7 days', stats.users.active],
            ['With two-factor authentication', stats.users.with_2fa]
          ]} />
          <Section title='Rooms' rows={[
            ['Group rooms', stats.rooms.groups],
            ['Direct chats', stats.rooms.direct]
          ]} />
          <Section title='Messages' rows={[
            ['Total', stats.messages.total],
            ['In the last 7 days', stats.messages.week],
            ...Object.entries(TYPES).map(([type, label]) => [label, stats.messages.types[type] ?? 0])
          ]} />
          <Section title='Storage' rows={[
            ['Photos, videos and documents', size(stats.storage.media)],
            ['Voice memos', size(stats.storage.voice_memos)],
            ['Profile and room pictures', size(stats.storage.avatars)],
            ['Database', size(stats.storage.database)],
            ['Free space on the server', size(stats.storage.free)]
          ]} />
        </div>
      )}
    </Dialog>
  )
}

export default AppStats
