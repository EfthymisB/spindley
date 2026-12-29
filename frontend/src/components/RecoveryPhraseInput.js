import React, { useState } from 'react'
import cryptoService from '../services/crypto'
import './RecoveryPhraseInput.css'
import { KeyRound, ClipboardPaste } from 'lucide-react'

function RecoveryPhraseInput ({ onPhraseSubmit, onCancel }) {
  const [phrase, setPhrase] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async () => {
    setError('')

    // Validate phrase format
    const validation = cryptoService.validateRecoveryPhrase(phrase)
    if (!validation.valid) {
      setError(validation.error)
      return
    }

    setLoading(true)

    try {
      // Derive master key from phrase
      const masterKey = await cryptoService.deriveMasterKeyFromPhrase(phrase)

      // Call parent callback with the master key
      await onPhraseSubmit(masterKey)
    } catch (err) {
      console.error('Recovery failed:', err)
      setError(
        'Failed to recover keys. Please check your phrase and try again.'
      )
      setLoading(false)
    }
  }

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      setPhrase(text)
      setError('')
    } catch (err) {
      console.error('Failed to paste:', err)
    }
  }

  return (
    <div className='recovery-input-overlay'>
      <div className='recovery-input-modal'>
        <div className='recovery-input-header'>
          <div className='key-icon'>
            <KeyRound size={40} />
          </div>
          <h2>Recover Your Keys</h2>
          <p>
            Enter your 24-word recovery phrase to restore your encrypted
            messages on this device.
          </p>
        </div>

        <div className='recovery-input-container'>
          <textarea
            className='recovery-phrase-textarea'
            placeholder='Enter your 24-word recovery phrase...&#10;Example: word1 word2 word3 ...'
            value={phrase}
            onChange={e => {
              setPhrase(e.target.value)
              setError('')
            }}
            rows={5}
            disabled={loading}
          />

          <button
            onClick={handlePaste}
            className='paste-button'
            disabled={loading}
          >
            <ClipboardPaste size={20} />
            <div>Paste from Clipboard</div>
          </button>

          {error && <div className='recovery-input-error'>{error}</div>}
        </div>

        <div className='recovery-input-actions'>
          {onCancel && (
            <button
              onClick={onCancel}
              className='cancel-recovery-button'
              disabled={loading}
            >
              Cancel
            </button>
          )}
          <button
            onClick={handleSubmit}
            className='submit-recovery-button'
            disabled={loading || phrase.trim().length === 0}
          >
            {loading ? 'Recovering...' : 'Recover Keys'}
          </button>
        </div>

        <div className='recovery-help'>
          <p>
            <strong>Lost your recovery phrase?</strong> The administrator
            of this server can reset your account.
            <br />
            Earlier messages cannot be recovered without the phrase.
          </p>
        </div>
      </div>
    </div>
  )
}

export default RecoveryPhraseInput
