import { ArrowRight, Users, Menu, Hash, MessageCircle } from 'lucide-react'
import SpindleMark from './SpindleMark'
import './WelcomePage.css'

export default function WelcomePage ({ username, stats, onRoomSelect, rooms, openSidebar }) {
  const unread = rooms.filter(room => room.unread_count > 0)
  const recent = [...rooms].sort((a, b) =>
    Number(b.unread_count > 0) - Number(a.unread_count > 0) ||
    (Date.parse(b.last_message?.time) || 0) - (Date.parse(a.last_message?.time) || 0)
  ).slice(0, 5)

  return (
    <main className='welcome-page'>
      <button className='home-menu' onClick={() => openSidebar('rooms')}>
        <Menu size={19} /> Chats
      </button>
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
        {stats && <details className='my-activity'>
          <summary>My activity</summary>
          <dl>
            <dt>Messages sent today</dt><dd>{stats.messages_sent_today}</dd>
            <dt>People online</dt><dd>{stats.online_users}</dd>
            <dt>Minutes in calls this week</dt><dd>{stats.total_call_time}</dd>
            <dt>Unread messages</dt><dd>{stats.unread_messages}</dd>
            <dt>Mentions</dt><dd>{stats.unread_mentions}</dd>
            <dt>Missed calls</dt><dd>{stats.missed_calls}</dd>
            <dt>Active rooms</dt><dd>{stats.active_rooms}</dd>
          </dl>
        </details>}
      </div>
    </main>
  )
}
