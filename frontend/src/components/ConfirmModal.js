import React from 'react'
import { X, TriangleAlert } from 'lucide-react'
import './ConfirmModal.css'

function ConfirmModal({
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  onConfirm,
  onCancel,
  variant = 'default' // 'default' or 'danger'
}) {
  return (
    <div className='confirm-modal-overlay' onClick={onCancel}>
      <div className='confirm-modal' onClick={e => e.stopPropagation()}>
        <div className='confirm-modal-header'>
          {variant === 'danger' && <TriangleAlert size={24} className='danger-icon' />}
          <h3>{title}</h3>
          <button className='confirm-modal-close' onClick={onCancel}>
            <X size={20} />
          </button>
        </div>
        <div className='confirm-modal-body'>
          <p>{message}</p>
        </div>
        <div className='confirm-modal-footer'>
          <button className='confirm-modal-btn cancel' onClick={onCancel}>
            {cancelText}
          </button>
          <button
            className={`confirm-modal-btn confirm ${variant === 'danger' ? 'danger' : ''}`}
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  )
}

export default ConfirmModal
