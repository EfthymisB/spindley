import { PhoneCall, PhoneOutgoing } from 'lucide-react'
import Avatar from './Avatar'
import StatusDot from './StatusDot'
import Utils from './Utils'
import { statusLabel } from '../utils/people'

// Who is online comes first
function PeopleList ({ people, callsBlocked, directCallWith, onMessage, onCall, onShow }) {
  const sorted = [...people].sort((a, b) => a.display_name.localeCompare(b.display_name))
  return [['Online', true], ['Offline', false]].map(([title, online]) => {
    const group = sorted.filter(person => person.is_online === online)
    return group.length > 0 && (
      <section key={title} aria-label={title}>
        <h3>{title}</h3>
        {group.map(person => {
          const calling = directCallWith === person.username
          return (
            <div key={person.id} className='user-item'>
              <button className='user-icon-wrapper' onClick={() => onShow(person.id)}
                title={`About ${person.display_name}`} aria-label={`About ${person.display_name}`}>
                <Avatar avatarUrl={person.avatar_url} username={person.username} size='medium' />
                <StatusDot person={person} />
              </button>
              <button className={online ? 'person-name' : 'person-name offline-username'}
                onClick={() => onMessage(person.id)} title={`Message ${person.display_name}`}>
                {person.display_name}
              </button>
              {online && person.status !== 'available' && (
                <small className='person-status'>{statusLabel(person)}</small>
              )}
              {!online && person.last_login && (
                <time className='user-last-seen' dateTime={person.last_login}
                  title={new Date(person.last_login).toLocaleString()}>
                  {Utils.lastSeen(person.last_login)}
                </time>
              )}
              <button className={`user-call-icon ${calling ? 'in-call' : ''}`}
                onClick={() => onCall(person.username)}
                disabled={Boolean(callsBlocked)}
                title={calling ? `In a call with ${person.display_name}` : callsBlocked || `Call ${person.display_name}`}>
                {calling ? <PhoneCall size={16} /> : <PhoneOutgoing size={16} />}
              </button>
            </div>
          )
        })}
      </section>
    )
  })
}

export default PeopleList
