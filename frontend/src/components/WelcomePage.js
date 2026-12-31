import { Users } from 'lucide-react'
import SpindleMark from './SpindleMark'
import { RoomSummary } from './RoomItem'
import './WelcomePage.css'

// Eight half waves across two screens, so that moving by one screen looks the same
const wave = (y, height) => `M0 ${y} q12.5 ${-height} 25 0${' t25 0'.repeat(7)}`
const THREADS = [
  Array.from({ length: 6 }, (_, i) => ({ d: wave(30 + i * 1.8, 12 + i * 1.7), opacity: 0.12 + i * 0.03 })),
  Array.from({ length: 7 }, (_, i) => ({ d: wave(66 + i * 1.9, 18 - i * 1.7), opacity: 0.36 - i * 0.04 }))
]

const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`

export default function WelcomePage ({ username, userId, onRoomSelect, rooms, openSidebar }) {
  const unread = rooms.filter(room => room.unread_count > 0)
  const recent = [...rooms].sort((a, b) =>
    Number(b.unread_count > 0) - Number(a.unread_count > 0) ||
    (Date.parse(b.last_message?.time) || 0) - (Date.parse(a.last_message?.time) || 0)
  ).slice(0, 5)

  return (
    <main className='welcome-page'>
      <div className='home-threads' aria-hidden>
        {THREADS.map((paths, i) => (
          <svg key={i} viewBox='0 0 200 100' preserveAspectRatio='none'>
            {paths.map(path => <path key={path.d} {...path} />)}
          </svg>
        ))}
      </div>
      <div className='home-scroll'>
        <div className='home-body'>
          <SpindleMark className='home-symbol' size={52} />
          <h1>{rooms.length ? 'Welcome back' : 'Welcome'}, {username}</h1>
          <p>{!rooms.length ? 'Find someone to message or create a room for your group.'
            : unread.length
              ? `${count(unread.reduce((sum, room) => sum + room.unread_count, 0), 'unread message')} in ${count(unread.length, 'chat')}`
              : 'You are all caught up.'}</p>
          {recent.length > 0 && <section aria-label='Recent conversations'>
            {recent.map(room => (
              <button className='recent-chat' key={room.name} onClick={() => onRoomSelect(room)}>
                <RoomSummary room={room} userId={userId} />
              </button>
            ))}
          </section>}
          <button className='find-people' onClick={() => openSidebar('users')}>
            <Users size={18} /> Find people
          </button>
        </div>
      </div>
    </main>
  )
}
