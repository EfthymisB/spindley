import React from 'react'
import './E2EESetupModal.css'

function E2EESetupModal({ isOpen, currentAttempt, maxAttempts }) {
  if (!isOpen) return null

  const progress = ((currentAttempt + 1) / maxAttempts) * 100

  return (
    <div className="e2ee-setup-overlay">
      <div className="e2ee-setup-modal">
        <div className="e2ee-setup-icon">
          <div className="lock-animation">
            <svg width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" strokeWidth="2"/>
              <path d="M7 11V7a5 5 0 0 1 10 0v4" strokeWidth="2"/>
            </svg>
          </div>
        </div>

        <h2>Setting Up End-to-End Encryption</h2>
        <p>Establishing secure keys for this room...</p>

        <div className="e2ee-progress-container">
          <div className="e2ee-progress-bar">
            <div
              className="e2ee-progress-fill"
              style={{ width: `${progress}%` }}
            ></div>
          </div>
          <div className="e2ee-progress-text">
            Attempt {currentAttempt + 1} of {maxAttempts}
          </div>
        </div>
      </div>
    </div>
  )
}

export default E2EESetupModal
