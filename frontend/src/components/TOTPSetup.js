import React, { useState, useEffect } from 'react'
import QRCode from 'qrcode'
import { setupTOTP, enableTOTP } from '../services/api'
import './TOTPSetup.css'

function TOTPSetup({ onCompleted, onSkip }) {
  const [loading, setLoading] = useState(true)
  const [qrCodeUrl, setQrCodeUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [error, setError] = useState('')
  const [step, setStep] = useState(1) // 1 = show QR, 2 = verify

  useEffect(() => {
    initTOTP()
  }, [])

  const initTOTP = async () => {
    setLoading(true)
    setError('')
    try {
      const response = await setupTOTP()
      const { qr_uri, secret } = response.data

      // Generate QR code from URI
      const qrDataUrl = await QRCode.toDataURL(qr_uri)
      setQrCodeUrl(qrDataUrl)
      setSecret(secret)
      setLoading(false)
    } catch (err) {
      console.error('Failed to setup TOTP:', err)
      setError('Failed to initialize 2FA setup')
      setLoading(false)
    }
  }

  const handleVerify = async () => {
    if (totpCode.length !== 6) {
      setError('Please enter a 6-digit code')
      return
    }

    try {
      const response = await enableTOTP(totpCode)
      onCompleted(response.data)
    } catch (err) {
      console.error('Failed to verify TOTP:', err)
      setError(err.response?.data?.detail || 'Invalid code. Please try again.')
      setTotpCode('')
    }
  }

  const handleCodeChange = e => {
    const value = e.target.value.replace(/\D/g, '').slice(0, 6)
    setTotpCode(value)
    setError('')
  }

  if (loading) {
    return (
      <div className="totp-overlay">
        <div className="totp-modal">
          <div className="totp-loading">Setting up 2FA...</div>
        </div>
      </div>
    )
  }

  return (
    <div className="totp-overlay">
      <div className="totp-modal">
        <div className="totp-header">
          <div className="totp-icon">🔐</div>
          <h2>Set Up Two-Factor Authentication</h2>
          <p>Add an extra layer of security to your account</p>
        </div>

        {step === 1 && !qrCodeUrl ? (
          <>
            <div className="totp-error" role="alert">{error}</div>
            <button onClick={onSkip} className="skip-button">Skip for Now</button>
            <button onClick={initTOTP} className="next-button">Retry</button>
          </>
        ) : step === 1 ? (
          <>
            <div className="totp-instructions">
              <h3>Step 1: Scan QR Code</h3>
              <p>
                Open your authenticator app (Google Authenticator, Authy, etc.)
                and scan this QR code:
              </p>
            </div>

            <div className="qr-code-container">
              {qrCodeUrl && (
                <img src={qrCodeUrl} alt="TOTP QR Code" className="qr-code" />
              )}
            </div>

            <div className="manual-entry">
              <p>
                <strong>Can't scan?</strong> Enter this code manually:
              </p>
              <div className="secret-code">{secret}</div>
            </div>

            <div className="totp-actions">
              <button onClick={onSkip} className="skip-button">
                Skip for Now
              </button>
              <button onClick={() => setStep(2)} className="next-button">
                Next →
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="totp-instructions">
              <h3>Step 2: Verify Code</h3>
              <p>Enter the 6-digit code from your authenticator app:</p>
            </div>

            <div className="code-input-container">
              <input
                type="text"
                className="code-input"
                value={totpCode}
                onChange={handleCodeChange}
                placeholder="000000"
                maxLength={6}
                autoFocus
              />
              {error && <div className="totp-error">{error}</div>}
            </div>

            <div className="totp-actions">
              <button onClick={() => setStep(1)} className="back-button">
                ← Back
              </button>
              <button
                onClick={handleVerify}
                className="verify-button"
                disabled={totpCode.length !== 6}
              >
                Verify & Enable 2FA
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default TOTPSetup
