import React from 'react'
import { AlertTriangle, Shield } from 'lucide-react'
import './KeyWarning.css'

function KeyWarning ({ onBackupClick, onDismiss }) {
  return (
    <div className='key-warning-banner'>
      <div className='key-warning-content'>
        <AlertTriangle size={24} color='#ff9800' />
        <div>
          <strong>Backup your encryption keys!</strong>
          <p>
            Your messages are end-to-end encrypted. If you lose your device or
            clear browser data, you'll lose access to your message history
            unless you have a backup.
          </p>
        </div>
      </div>
      <div className='key-warning-actions'>
        <button className='btn-backup' onClick={onBackupClick}>
          <Shield size={18} /> Backup Now
        </button>
        <button className='btn-dismiss' onClick={onDismiss}>
          Remind Later
        </button>
      </div>
    </div>
  )
}

export default KeyWarning
