import { statusLabel } from '../utils/people'

const StatusDot = ({ person }) => (
  <span
    className={`status-dot ${person.is_online ? `online ${person.status ?? ''}` : 'offline'}`}
    title={statusLabel(person)}
  />
)

export default StatusDot
