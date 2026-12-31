import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, BellOff, ChartColumn, Inbox, KeyRound, LogOut, MessageSquareWarning, MonitorX, Shield, Smartphone, Users } from 'lucide-react'
import AppStats from './AppStats'
import AvatarUpload from './AvatarUpload'
import { FeedbackForm, FeedbackInbox } from './Feedback'
import StatusDot from './StatusDot'
import TOTPSetup from './TOTPSetup'
import UserAdmin from './UserAdmin'
import { changePassword, disableTOTP, getCurrentUser, signOutOtherDevices, updateProfile } from '../services/api'
import { PRESENCE, STATUSES } from '../utils/people'
import './UserTab.css'
import { android, firebase } from '../utils/notifications'

function UserTab ({
  alerts, onAlertsChange,
  person, onAvatarUpload, onProfileChange, soundEnabled, onSoundChange, onBackup, onSignOut, setToast, stats
}) {
  const [account, setAccount] = useState(null)
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState(null) // 'feedback', 'inbox', 'users', 'stats' or 'totp'

  useEffect(() => {
    getCurrentUser().then(({ data }) => setAccount(data)).catch(() => {
      setToast({ message: 'Could not load your account settings.', type: 'error' })
    })
  }, [])

  // Returns whether it worked
  const run = async (action, message) => {
    setBusy(true)
    try {
      await action()
      if (message) setToast({ message, type: 'success' })
      return true
    } catch (err) {
      const detail = err.response?.data?.detail
      setToast({ message: typeof detail === 'string' ? detail : 'That did not work. Please try again.', type: 'error' })
      return false
    } finally {
      setBusy(false)
    }
  }

  const saveProfile = (change, message) => run(async () => {
    const { data } = await updateProfile(change)
    onProfileChange({ display_name: data.display_name, status: data.status })
    setAccount(account => account && { ...account, presence: data.presence })
  }, message)

  const savePassword = async event => {
    event.preventDefault()
    const form = event.currentTarget
    const { password, otp, newPassword, repeated } = Object.fromEntries(new FormData(form))
    if (newPassword !== repeated) return setToast({ message: 'The new passwords are not the same.', type: 'warning' })
    if (await run(
      () => changePassword(password, otp, newPassword),
      'Password changed. Your other devices are signed out.'
    )) {
      form.reset()
      form.closest('details').open = false
    }
  }

  const turnOffTotp = async event => {
    event.preventDefault()
    const { password, otp } = Object.fromEntries(new FormData(event.currentTarget))
    const replace = event.nativeEvent.submitter?.value === 'replace'
    if (await run(() => disableTOTP(password, otp), replace ? null : 'Two-factor authentication is off.')) {
      setAccount(account => ({ ...account, totp_enabled: false }))
      if (replace) setDialog('totp')
    }
  }

  const signOutOthers = () => {
    if (window.confirm('Sign out on all your other devices?')) {
      run(signOutOtherDevices, 'Your other devices are signed out.')
    }
  }

  const codeField = account?.totp_enabled && (
    <label>Authenticator code
      <input name='otp' inputMode='numeric' autoComplete='one-time-code' pattern='[0-9]{6}' maxLength={6} required />
    </label>
  )
  const currentPassword = (
    <label>Current password
      <input name='password' type='password' autoComplete='current-password' required />
    </label>
  )

  return (
    <>
      <div className='tab-content user-tab'>
        <div className='user-tab-profile'>
          <div className='user-icon-wrapper'>
            <AvatarUpload
              currentAvatarUrl={person.avatar_url}
              username={person.display_name}
              onUpload={onAvatarUpload}
              setToast={setToast}
            />
            <StatusDot person={person} />
          </div>
          <div>
            <strong>{person.display_name}</strong>
            <small>@{person.username}</small>
            <small>Select the photo to change it</small>
          </div>
        </div>

        <section>
          <form key={person.display_name} onSubmit={event => {
            event.preventDefault()
            saveProfile({ display_name: new FormData(event.currentTarget).get('displayName') }, 'Display name saved.')
          }}>
            <label>Display name
              <span className='user-tab-row'>
                <input name='displayName' defaultValue={person.display_name} placeholder={person.username}
                  maxLength={50} autoComplete='off' />
                <button className='settings-button' disabled={busy}>Save</button>
              </span>
            </label>
            <small>You still sign in as {person.username}, and people tag you with @{person.username}.</small>
          </form>
        </section>

        <section>
          <fieldset className='user-tab-status'>
            <legend>Status</legend>
            {STATUSES.map(({ id, label }) => (
              <label key={id}>
                <input type='radio' name='status' checked={person.status === id} onChange={() => saveProfile({ status: id })} />
                {label}
                <StatusDot person={{ is_online: true, status: id }} />
              </label>
            ))}
          </fieldset>
          <small>{STATUSES.find(({ id }) => id === person.status)?.hint}</small>
          <label className='user-tab-check'>
            <input type='checkbox' checked={soundEnabled} onChange={event => onSoundChange(event.target.checked)} />
            {soundEnabled ? <Bell size={18} /> : <BellOff size={18} />} Message sounds on this device
          </label>
          {android && <>
            <label className='user-tab-check'>
              <input type='checkbox' checked={alerts} onChange={event => onAlertsChange(event.target.checked)} />
              <Bell size={18} /> Background message notifications
            </label>
            <small>{firebase ? 'Google delivers the alerts, but cannot read who wrote or what.' : 'Alerts require a live connection in this build.'} Muted rooms, Focus and Do Not Disturb stay quiet.</small>
          </>}
        </section>

        <section>
          {/* Until it is saved, the old choice looks selected and selecting it again does nothing */}
          <fieldset className='user-tab-status' disabled={!account || busy}>
            <legend>Who sees when you’re online</legend>
            {PRESENCE.map(({ id, label }) => (
              <label key={id}>
                <input type='radio' name='presence' checked={account?.presence === id}
                  onChange={() => saveProfile({ presence: id })} />
                {label}
              </label>
            ))}
          </fieldset>
          <small>{PRESENCE.find(({ id }) => id === account?.presence)?.hint}</small>
          {account && account.presence !== 'everyone' && (
            <small>Writing, reading and calls still show that you are here. Administrators can see when you last signed in.</small>
          )}
        </section>

        <section>
          <h3>Security</h3>
          <details>
            <summary><KeyRound size={18} /> Change password</summary>
            <form onSubmit={savePassword}>
              <input type='hidden' name='username' autoComplete='username' value={person.username} />
              {currentPassword}
              <label>New password
                <input name='newPassword' type='password' autoComplete='new-password' minLength={12} required />
              </label>
              <label>Repeat new password
                <input name='repeated' type='password' autoComplete='new-password' minLength={12} required />
              </label>
              {codeField}
              <button className='settings-button primary' disabled={busy || !account}>Change password</button>
            </form>
          </details>
          <details>
            <summary>
              <Smartphone size={18} /> Two-factor authentication
              {account && <em>{account.totp_enabled ? 'On' : 'Off'}</em>}
            </summary>
            {account?.totp_enabled ? (
              <form onSubmit={turnOffTotp}>
                {currentPassword}
                {codeField}
                <button className='settings-button primary' value='replace' disabled={busy}>Use another authenticator</button>
                <button className='settings-button danger' value='off' disabled={busy}>Turn off</button>
              </form>
            ) : account && (
              <form onSubmit={event => { event.preventDefault(); setDialog('totp') }}>
                <small>Ask for a code from your phone when you sign in. This signs out your other devices.</small>
                <button className='settings-button primary'>Set up</button>
              </form>
            )}
          </details>
          <button className='settings-button' title='Backup encryption keys' onClick={onBackup}>
            <Shield size={18} /> Encryption key backup
          </button>
        </section>

        {stats && (
          <details>
            <summary>My activity</summary>
            <dl className='my-activity'>
              <dt>Messages sent today</dt><dd>{stats.messages_sent_today}</dd>
              <dt>People online</dt><dd>{stats.online_users}</dd>
              <dt>Minutes in calls this week</dt><dd>{stats.total_call_time}</dd>
              <dt>Unread messages</dt><dd>{stats.unread_messages}</dd>
              <dt>Mentions</dt><dd>{stats.unread_mentions}</dd>
              <dt>Missed calls</dt><dd>{stats.missed_calls}</dd>
              <dt>Active rooms</dt><dd>{stats.active_rooms}</dd>
            </dl>
          </details>
        )}

        <section>
          <h3>Help improve Spindley</h3>
          <button className='settings-button' onClick={() => setDialog('feedback')}>
            <MessageSquareWarning size={18} /> Send feedback
          </button>
        </section>

        {account?.is_admin && (
          <section>
            <h3>Administration</h3>
            <button className='settings-button' onClick={() => setDialog('users')}>
              <Users size={18} /> Manage users
            </button>
            <button className='settings-button' onClick={() => setDialog('inbox')}>
              <Inbox size={18} /> Received feedback
            </button>
            <button className='settings-button' onClick={() => setDialog('stats')}>
              <ChartColumn size={18} /> App statistics
            </button>
          </section>
        )}

        <section>
          <button className='settings-button' disabled={busy} onClick={signOutOthers}>
            <MonitorX size={18} /> Sign out other devices
          </button>
          <button className='settings-button danger' onClick={onSignOut}>
            <LogOut size={18} /> Sign out
          </button>
        </section>
      </div>

      {/* Beside the tab, so they keep their own form styles */}
      {dialog === 'feedback' && (
        <FeedbackForm onClose={() => setDialog(null)} onSent={() => {
          setDialog(null)
          setToast({ message: 'Thank you! Your feedback was sent.', type: 'success' })
        }} />
      )}
      {dialog === 'inbox' && <FeedbackInbox onClose={() => setDialog(null)} />}
      {dialog === 'stats' && <AppStats onClose={() => setDialog(null)} />}
      {dialog === 'users' && <UserAdmin account={account} onClose={() => setDialog(null)} />}
      {/* Turning it on replaces the session, so the app starts again with the new one */}
      {dialog === 'totp' && createPortal(
        <TOTPSetup onCompleted={() => window.location.reload()} onSkip={() => setDialog(null)} />,
        document.body
      )}
    </>
  )
}

export default UserTab
