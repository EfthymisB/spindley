import { useState } from 'react'
import cryptoService from '../services/crypto'
import { finishPasswordReset, startPasswordReset } from '../services/api'

// With a code from an administrator. The person confirms it with something only they have.
function PasswordReset ({ onSignedIn, onCancel }) {
  const [reset, setReset] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const openChallenge = async phrase => {
    const checked = cryptoService.validateRecoveryPhrase(phrase)
    if (!checked.valid) throw new Error(checked.error)
    try {
      const privateKey = await cryptoService.decryptPrivateKeyWithMasterKey(
        reset.encrypted_private_key, await cryptoService.deriveMasterKeyFromPhrase(phrase))
      const opened = await window.crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey,
        Uint8Array.from(atob(reset.challenge), c => c.charCodeAt(0)))
      return { privateKey, proof: new TextDecoder().decode(opened) }
    } catch {
      throw new Error('This is not the recovery phrase of this account.')
    }
  }

  const submit = async event => {
    event.preventDefault()
    const { code, password, repeated, otp, phrase } = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      if (!reset) {
        const { data } = await startPasswordReset(code)
        return setReset({ ...data, code })
      }
      if (password !== repeated) throw new Error('The new passwords are not the same.')
      const { privateKey, proof } = reset.proof === 'phrase' ? await openChallenge(phrase) : { proof: otp }
      const { data } = await finishPasswordReset(reset.code, password, proof)
      if (privateKey) {
        // No need to ask for the recovery phrase again
        cryptoService.keyPair = { privateKey }
        await cryptoService.savePrivateKey(data.user_id)
      }
      await onSignedIn({ user_id: data.user_id, username: data.username })
    } catch (err) {
      const detail = err.response ? err.response.data?.detail : err.message
      setError(typeof detail === 'string' ? detail : 'That did not work. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>Choose a new password</h1>
      <p>{reset ? `For the account ${reset.username}.` : 'Enter the code you got from the administrator of this server.'}</p>
      <form onSubmit={submit} aria-busy={busy}>
        {!reset ? (
          <label>Reset code
            <input key='code' name='code' autoComplete='off' autoCapitalize='none' required />
          </label>
        ) : (
          <>
            <input type='hidden' name='username' autoComplete='username' value={reset.username} />
            <label>New password
              <input name='password' type='password' autoComplete='new-password' placeholder='At least 12 characters'
                minLength={12} required />
            </label>
            <label>Repeat new password
              <input name='repeated' type='password' autoComplete='new-password' minLength={12} required />
            </label>
            {reset.proof === 'otp' && (
              <label>Authenticator code
                <input name='otp' inputMode='numeric' autoComplete='one-time-code' pattern='[0-9]{6}' maxLength={6} required />
              </label>
            )}
            {reset.proof === 'phrase' && (
              <label>Recovery phrase
                <textarea name='phrase' rows={4} autoComplete='off' autoCapitalize='none' spellCheck={false}
                  placeholder='The 24 words you saved when you created your account' required />
              </label>
            )}
          </>
        )}
        {error && <div role='alert' className='error'>{error}</div>}
        <button type='submit' disabled={busy}>{busy ? 'Please wait...' : reset ? 'Save and sign in' : 'Continue'}</button>
      </form>
      <p className='login-switch'><button disabled={busy} onClick={onCancel}>Back to sign in</button></p>
    </>
  )
}

export default PasswordReset
