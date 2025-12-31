import React, { useState } from 'react'
import { verifyTOTP } from '../services/api'
import './TOTPVerify.css'

function TOTPVerify({ onVerified, onCancel, userId }) {
  const [totpCode, setTotpCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [trustDevice, setTrustDevice] = useState(false)

  const handleVerify = async () => {
    if (totpCode.length !== 6) {
      setError('Please enter a 6-digit code')
      return
    }

    setLoading(true)
    setError('')

    try {
      await verifyTOTP(totpCode)

      // Save trusted device flag if user opted in
      if (trustDevice && userId) {
        localStorage.setItem(`trusted_device_${userId}`, 'true')
        console.log('✅ Device marked as trusted')
      }

      onVerified()
    } catch (err) {
      console.error('2FA verification failed:', err)
      setError(err.response?.data?.detail || 'Invalid code. Please try again.')
      setTotpCode('')
      setLoading(false)
    }
  }

  const handleCodeChange = e => {
    const value = e.target.value.replace(/\D/g, '').slice(0, 6)
    setTotpCode(value)
    setError('')
  }

  const handleKeyPress = e => {
    if (e.key === 'Enter' && totpCode.length === 6) {
      handleVerify()
    }
  }

  return (
    <div className="totp-verify-overlay">
      <div className="totp-verify-modal">
        <div className="totp-verify-header">
          <div className="totp-verify-icon">🔐</div>
          <h2>Two-Factor Authentication</h2>
          <p>Enter the 6-digit code from your authenticator app</p>
        </div>

        <div className="totp-verify-input-container">
          <input
            type="text"
            className="totp-verify-input"
            value={totpCode}
            onChange={handleCodeChange}
            onKeyPress={handleKeyPress}
            placeholder="000000"
            maxLength={6}
            autoFocus
            disabled={loading}
          />
          {error && <div className="totp-verify-error">{error}</div>}
        </div>

        <div className="totp-verify-trust">
          <label className="totp-verify-trust-label">
            <input
              type="checkbox"
              checked={trustDevice}
              onChange={e => setTrustDevice(e.target.checked)}
              disabled={loading}
            />
            <span>Trust this device (skip 2FA on next login)</span>
          </label>
        </div>

        <div className="totp-verify-actions">
          {onCancel && (
            <button
              onClick={onCancel}
              className="totp-verify-cancel"
              disabled={loading}
            >
              Cancel
            </button>
          )}
          <button
            onClick={handleVerify}
            className="totp-verify-button"
            disabled={loading || totpCode.length !== 6}
          >
            {loading ? 'Verifying...' : 'Verify'}
          </button>
        </div>

        <div className="totp-verify-help">
          <p>Lost access to your authenticator? Contact support.</p>
        </div>
      </div>
    </div>
  )
}

export default TOTPVerify
