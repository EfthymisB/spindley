import React, { useState, useEffect } from 'react'
import './RecoveryPhraseSetup.css'

function RecoveryPhraseSetup({ recoveryPhrase, onConfirmed, onCancel }) {
  const [step, setStep] = useState(1) // 1 = show phrase, 2 = verify
  const [verificationInput, setVerificationInput] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const words = recoveryPhrase.split(' ')

  const handleCopy = async () => {
    try {
      // Try modern Clipboard API first (works on most browsers)
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(recoveryPhrase)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
        return
      }

      // Fallback for older browsers and iOS Safari
      const textArea = document.createElement('textarea')
      textArea.value = recoveryPhrase
      textArea.style.position = 'fixed'
      textArea.style.left = '-999999px'
      textArea.style.top = '-999999px'
      document.body.appendChild(textArea)
      textArea.focus()
      textArea.select()

      try {
        const successful = document.execCommand('copy')
        if (successful) {
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        } else {
          alert('Could not copy. Please manually select and copy the text.')
        }
      } catch (err) {
        alert('Could not copy. Please manually select and copy the text.')
      } finally {
        document.body.removeChild(textArea)
      }
    } catch (err) {
      console.error('Copy failed:', err)
      alert('Could not copy. Please manually select and copy the text.')
    }
  }

  const handleContinue = () => {
    setStep(2)
  }

  const handleVerify = () => {
    const normalized1 = recoveryPhrase.trim().toLowerCase().replace(/\s+/g, ' ')
    const normalized2 = verificationInput.trim().toLowerCase().replace(/\s+/g, ' ')

    if (normalized1 === normalized2) {
      onConfirmed()
    } else {
      setError('The phrase you entered does not match. Please try again.')
      setVerificationInput('')
    }
  }

  return (
    <div className="recovery-phrase-overlay">
      <div className="recovery-phrase-modal">
        {onCancel && <button className="back-button" onClick={onCancel}>Cancel replacement</button>}
        {step === 1 ? (
          <>
            <div className="recovery-phrase-header">
              <div className="shield-icon">🛡️</div>
              <h2>Save Your Recovery Phrase</h2>
              <p>
                Keep these 24 words safe to recover your encryption key on another device.
                {onCancel && ' The new phrase takes effect after you confirm your account password.'}
              </p>
            </div>

            <div className="recovery-phrase-warning">
              <strong>⚠️ Important:</strong>
              <ul>
                <li>Write this phrase down on paper</li>
                <li>Store it in a secure location</li>
                <li>NEVER share it with anyone</li>
                <li>We cannot recover it if you lose it</li>
              </ul>
            </div>

            <div className="recovery-phrase-grid">
              {words.map((word, index) => (
                <div key={index} className="recovery-phrase-word">
                  <span className="word-number">{index + 1}.</span>
                  <span className="word-text">{word}</span>
                </div>
              ))}
            </div>

            <div className="recovery-phrase-actions">
              <button onClick={handleCopy} className="copy-button">
                {copied ? '✓ Copied!' : '📋 Copy to Clipboard'}
              </button>
              <button onClick={handleContinue} className="continue-button">
                I've Saved It →
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="recovery-phrase-header">
              <div className="shield-icon">✓</div>
              <h2>Verify Your Recovery Phrase</h2>
              <p>
                Please enter your recovery phrase to confirm you saved it
                correctly.
              </p>
            </div>

            <div className="verification-input-container">
              <textarea
                className="verification-input"
                placeholder="Enter all 24 words separated by spaces..."
                value={verificationInput}
                onChange={e => {
                  setVerificationInput(e.target.value)
                  setError('')
                }}
                rows={4}
              />
              {error && <div className="verification-error">{error}</div>}
            </div>

            <div className="recovery-phrase-actions">
              <button onClick={() => setStep(1)} className="back-button">
                ← Back
              </button>
              <button onClick={handleVerify} className="verify-button">
                Verify & Continue
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default RecoveryPhraseSetup
