import React, { useEffect } from 'react'
import { X, UserPlus, UserMinus, Info, TriangleAlert } from 'lucide-react'
import './Toast.css'

function Toast ({ message, type = 'info', onClose, duration = 5000 }) {
  useEffect(() => {
    const timer = setTimeout(onClose, duration)
    return () => clearTimeout(timer)
    // onClose is new on every render, and would restart the timer
  }, [duration, message])

  const icons = {
    added: <UserPlus size={20} />,
    removed: <UserMinus size={20} />,
    info: <Info size={20} />,
    warning: <TriangleAlert size={20} />
  }

  return (
    <div className={`toast toast-${type}`}>
      {icons[type]}
      <span className='toast-message'>{message}</span>
      <button className='toast-close' onClick={onClose}>
        <X size={16} />
      </button>
    </div>
  )
}

export default Toast
