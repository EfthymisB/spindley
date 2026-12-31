import { ArrowRight, Users, Hash, MessageCircle } from 'lucide-react'
import SpindleMark from './SpindleMark'
import './WelcomePage.css'

export default function WelcomePage ({ username, onRoomSelect, rooms, openSidebar }) {
  const unread = rooms.filter(room => room.unread_count > 0)
  const recent = [...rooms].sort((a, b) =>
    Number(b.unread_count > 0) - Number(a.unread_count > 0) ||
    (Date.parse(b.last_message?.time) || 0) - (Date.parse(a.last_message?.time) || 0)
  ).slice(0, 5)

  return (
    <main className='welcome-page'>
      <div className='home-body'>
        <SpindleMark className='home-symbol' size={36} />
        <h1>{rooms.length ? 'Welcome back' : 'Welcome'}, {username}</h1>
        <p>{!rooms.length ? 'Find someone to message or create a room for your group.'
          : unread.length ? 'Catch up on your unread conversations.' : 'You are all caught up.'}</p>
        {recent.length > 0 && <section aria-label='Recent conversations'>
          {recent.map(room => (
            <button className='recent-chat' key={room.name} onClick={() => onRoomSelect(room)}>
              {room.room_type === 'dm' ? <MessageCircle size={18} /> : <Hash size={18} />}
              <span>{room.display_name || room.name}</span>
              {room.call && <b>In call</b>}
              {room.unread_count > 0 && <b>{room.unread_count} unread</b>}
              <ArrowRight size={17} />
            </button>
          ))}
        </section>}
        <button className='find-people' onClick={() => openSidebar('users')}>
          <Users size={18} /> Find people
        </button>
      </div>
    </main>
  )
}
