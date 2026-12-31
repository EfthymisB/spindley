import { MessageCircle, PhoneOutgoing } from 'lucide-react'
import Avatar from './Avatar'
import { Dialog } from './Feedback'
import StatusDot from './StatusDot'
import Utils from './Utils'
import { statusLabel } from '../utils/people'
import './PersonCard.css'

function PersonCard ({ person, rooms, callsBlocked, onMessage, onCall, onRoom, onClose }) {
  const shared = rooms.filter(room => room.room_type !== 'dm' && room.members?.some(({ id }) => id === person.id))
  return (
    <Dialog title={person.display_name} onClose={onClose}>
      <div className='person-card'>
        <div className='person-card-who'>
          <div className='user-icon-wrapper'>
            <Avatar avatarUrl={person.avatar_url} username={person.username} size='large' />
            <StatusDot person={person} />
          </div>
          <div>
            <span>@{person.username}</span>
            <span>{!person.is_online && person.last_login ? Utils.lastSeen(person.last_login) : statusLabel(person)}</span>
          </div>
        </div>
        <div className='person-card-actions'>
          <button className='settings-button primary' onClick={() => onMessage(person.id)}>
            <MessageCircle size={18} /> Message
          </button>
          <button className='settings-button' disabled={Boolean(callsBlocked)} title={callsBlocked || undefined}
            onClick={() => onCall(person.username)}>
            <PhoneOutgoing size={18} /> Call
          </button>
        </div>
        <h3>Rooms you share</h3>
        {!shared.length && <p>None yet</p>}
        {shared.map(room => (
          <button key={room.name} className='person-card-room' onClick={() => onRoom(room)}>
            <Avatar avatarUrl={room.avatar_url} username={room.display_name} size='medium' className='group-avatar' />
            <span>{room.display_name}</span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}

export default PersonCard
