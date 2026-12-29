import { useEffect, useState } from 'react'
import { Copy, X } from 'lucide-react'
import { Dialog } from './Feedback'
import Utils from './Utils'
import { cancelInvitation, getAccounts, inviteUser, manageAccount } from '../services/api'
import './UserAdmin.css'

// confirmed: asks for your password. danger: hard to undo or locks the person out.
const ACTIONS = {
  sign_out: { label: 'Sign out everywhere', text: 'Signs them out on all their devices. They can sign in again.' },
  soft_ban: {
    label: 'Soft ban',
    text: 'They can still sign in and read, but not send messages, react, share files, create rooms or make calls. They see a notice about it.'
  },
  ban: {
    label: 'Ban',
    danger: true,
    text: 'Signs them out everywhere. They cannot sign in, and see that they are banned when they try.'
  },
  lift_ban: { label: 'Lift ban', text: 'They can use Spindley as before.' },
  reset_password: {
    label: 'Reset password',
    confirmed: true,
    text: 'Signs them out everywhere and stops their old password. You get a code to give them. To choose a new password they also need their authenticator app, or their recovery phrase if they do not use one. Their messages stay readable.'
  },
  reset_account: {
    label: 'Reset everything',
    confirmed: true,
    danger: true,
    text: 'For someone who also lost their authenticator or recovery phrase. Removes their password, two-factor authentication and encryption key. They keep their name and rooms, but can read earlier messages only on a device they used before. Whoever has the code gets the account, so give it to them in person or by phone.'
  },
  make_admin: {
    label: 'Make administrator',
    confirmed: true,
    text: 'They can do everything you can do here, including removing you as administrator.'
  },
  remove_admin: { label: 'Remove as administrator', confirmed: true, text: 'They become an ordinary member.' }
}

const actionsFor = user => {
  if (user.is_admin) return ['remove_admin']
  if (user.ban === 'full') return ['lift_ban', 'soft_ban']
  const resets = ['sign_out', 'reset_password', 'reset_account']
  return user.ban ? ['lift_ban', 'ban', ...resets] : [...resets, 'soft_ban', 'ban', 'make_admin']
}

const BANS = { soft: 'Soft ban', full: 'Banned' }

function CodeToShare ({ code, message }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className='code-to-share' role='status'>
      <small>Send this privately. It works once, for 24 hours, and is not shown again.</small>
      <code>{code}</code>
      <button type='button' className='settings-button' onClick={() => {
        navigator.clipboard.writeText(message).then(() => setCopied(true)).catch(() => {})
      }}>
        <Copy size={18} /> {copied ? 'Copied' : 'Copy with instructions'}
      </button>
    </div>
  )
}

function UserAdmin ({ account, onClose }) {
  const [data, setData] = useState(null)
  const [chosen, setChosen] = useState(null) // { id, action }
  const [shared, setShared] = useState(null) // A new code: { id, code }, or { email, code } for an invitation
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async action => {
    setBusy(true)
    setError('')
    try {
      await action()
      setData((await getAccounts()).data)
    } catch (err) {
      const detail = err.response?.data?.detail
      setError(typeof detail === 'string' ? detail : 'That did not work. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { run(() => {}) }, [])

  const invite = event => {
    event.preventDefault()
    const form = event.currentTarget
    run(async () => {
      setShared((await inviteUser(new FormData(form).get('email'))).data)
      form.reset()
    })
  }

  const confirm = event => {
    event.preventDefault()
    const { password, otp } = Object.fromEntries(new FormData(event.currentTarget))
    const { id, action } = chosen
    run(async () => {
      const { data: { code } } = await manageAccount(id, action, { password, otp })
      setShared(code && { id, code })
      setChosen(null)
    })
  }

  const site = window.location.origin
  const alert = error && <div role='alert'>{error}</div>

  return (
    <Dialog title='Manage users' onClose={onClose}>
      <div className='user-admin'>
        {!chosen && alert}
        <form onSubmit={invite}>
          <label>Invite someone by email address
            <span className='user-tab-row'>
              <input name='email' type='email' autoComplete='off' maxLength={100} required />
              <button className='settings-button' disabled={busy}>Invite</button>
            </span>
          </label>
          <small>Spindley does not send emails. You get a code to pass on.</small>
        </form>
        {shared?.email && (
          <CodeToShare key={shared.code} code={shared.code} message={
            `Join me on Spindley: ${site}\nSelect "Create account" and use this email and code.\nEmail: ${shared.email}\nInvitation code: ${shared.code}\nThe code works once, for 24 hours.`
          } />
        )}
        {data?.invitations.map(({ id, email, expires }) => (
          <div key={id} className='user-admin-invitation'>
            <span>{email}<small>Invited, until {new Date(expires).toLocaleString()}</small></span>
            <button type='button' aria-label={`Cancel the invitation for ${email}`} title='Cancel invitation' disabled={busy}
              onClick={() => run(async () => {
                await cancelInvitation(id)
                if (shared?.email === email) setShared(null)
              })}>
              <X size={18} />
            </button>
          </div>
        ))}

        {!data && !error && <p role='status'>Loading...</p>}
        {data?.users.map(user => {
          const action = chosen?.id === user.id && ACTIONS[chosen.action]
          return (
            <details key={user.id} name='managed-user' onToggle={event => {
              if (!event.currentTarget.open && chosen?.id === user.id) setChosen(null)
            }}>
              <summary>
                <strong>{user.display_name}</strong>
                {user.id === account.id && <em>You</em>}
                {user.is_admin && <em>Administrator</em>}
                {user.ban && <em className='banned'>{BANS[user.ban]}</em>}
                {user.reset_pending && <em>Waiting for reset</em>}
              </summary>
              <small>
                @{user.username} · {user.email}<br />
                Joined {new Date(user.created_at).toLocaleDateString()}
                {user.last_login && ` · ${Utils.lastSeen(user.last_login)}`}<br />
                Two-factor authentication {user.totp_enabled ? 'on' : 'off'} · {user.devices} active{' '}
                {user.devices === 1 ? 'sign-in' : 'sign-ins'}
                {!user.has_key && <><br />Has not set up encryption yet</>}
              </small>
              {shared?.id === user.id && (
                <CodeToShare key={shared.code} code={shared.code} message={
                  `Choose a new Spindley password: ${site}\nSelect "Choose a new password" and enter this code: ${shared.code}\nThe code works once, for 24 hours.`
                } />
              )}
              {action ? (
                <form onSubmit={confirm}>
                  <p>{action.text}</p>
                  {action.confirmed && (
                    <>
                      <input type='hidden' name='username' autoComplete='username' value={account.username} />
                      <label>Your password
                        <input name='password' type='password' autoComplete='current-password' required />
                      </label>
                      {account.totp_enabled && (
                        <label>Your authenticator code
                          <input name='otp' inputMode='numeric' autoComplete='one-time-code' pattern='[0-9]{6}'
                            maxLength={6} required />
                        </label>
                      )}
                    </>
                  )}
                  {alert}
                  <div className='user-admin-actions'>
                    <button type='button' className='settings-button' disabled={busy} onClick={() => {
                      setChosen(null)
                      setError('')
                    }}>Cancel</button>
                    <button className={`settings-button ${action.danger ? 'danger' : 'primary'}`} disabled={busy}>
                      {action.label}
                    </button>
                  </div>
                </form>
              ) : user.id !== account.id && (
                <div className='user-admin-actions'>
                  {actionsFor(user).map(id => (
                    <button key={id} type='button' disabled={busy}
                      className={`settings-button ${ACTIONS[id].danger ? 'danger' : ''}`}
                      onClick={() => {
                        setError('')
                        setShared(null)
                        setChosen({ id: user.id, action: id })
                      }}>
                      {ACTIONS[id].label}
                    </button>
                  ))}
                </div>
              )}
            </details>
          )
        })}
      </div>
    </Dialog>
  )
}

export default UserAdmin
