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
  onClose = onCancel, // The X, Escape and clicks outside
  variant = 'default' // 'default' or 'danger'
}) {
  return (
    <div
      className='confirm-modal-overlay'
      role='dialog'
      aria-label={title}
      onClick={onClose}
      onKeyDown={e => e.key === 'Escape' && onClose()}
    >
      <div className='confirm-modal' onClick={e => e.stopPropagation()}>
        <div className='confirm-modal-header'>
          {variant === 'danger' && <TriangleAlert size={24} className='danger-icon' />}
          <h3>{title}</h3>
          <button className='confirm-modal-close' aria-label='Close' onClick={onClose}>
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
            autoFocus={variant !== 'danger'}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  )
}

export default ConfirmModal
