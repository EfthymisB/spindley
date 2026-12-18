import React from 'react'
import { BarChart3 } from 'lucide-react'

function PollButton({ onClick, disabled }) {
  return (
    <div className='input-action poll-button-container'>
      <button
        onClick={onClick}
        disabled={disabled}
        className='poll-button'
        title='Create poll'
      >
        <BarChart3 size={18} style={{ verticalAlign: 'middle' }} />
      </button>
    </div>
  )
}

export default PollButton
