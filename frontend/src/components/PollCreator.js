import React, { useState } from 'react'
import { X, Plus, Trash2, BarChart3 } from 'lucide-react'
import './PollCreator.css'

function PollCreator ({ onClose, onCreatePoll }) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [allowMultipleAnswers, setAllowMultipleAnswers] = useState(false)
  const [enableTimeLimit, setEnableTimeLimit] = useState(false)
  const [timeLimitHours, setTimeLimitHours] = useState(24)

  const addOption = () => {
    if (options.length < 10) {
      setOptions([...options, ''])
    }
  }

  const removeOption = index => {
    if (options.length > 2) {
      setOptions(options.filter((_, i) => i !== index))
    }
  }

  const updateOption = (index, value) => {
    const newOptions = [...options]
    newOptions[index] = value
    setOptions(newOptions)
  }

  const handleCreate = () => {
    // Validation
    if (!question.trim()) {
      return
    }

    const validOptions = options.filter(opt => opt.trim())
    if (validOptions.length < 2) {
      return
    }

    const pollData = {
      question: question.trim(),
      options: validOptions,
      allowMultipleAnswers,
      expiresAt: enableTimeLimit
        ? new Date(Date.now() + timeLimitHours * 60 * 60 * 1000).toISOString()
        : null,
      votes: {}
    }

    onCreatePoll(pollData)
    onClose()
  }

  const canCreate =
    question.trim() && options.filter(opt => opt.trim()).length >= 2

  return (
    <div className='poll-creator-overlay' onClick={onClose}>
      <div className='poll-creator-modal' onClick={e => e.stopPropagation()}>
        <div className='poll-creator-header'>
          <div className='poll-creator-title'>
            <BarChart3 size={24} />
            <h2>Create Poll</h2>
          </div>
          <button onClick={onClose} className='poll-creator-close-btn'>
            <X size={24} />
          </button>
        </div>

        <div className='poll-creator-content'>
          {/* Question */}
          <div className='poll-creator-section'>
            <label>Question</label>
            <input
              type='text'
              placeholder='Ask a question...'
              value={question}
              onChange={e => setQuestion(e.target.value)}
              maxLength={200}
              autoFocus
            />
          </div>

          {/* Options */}
          <div className='poll-creator-section'>
            <label>Options</label>
            <div className='poll-options-list'>
              {options.map((option, index) => (
                <div key={index} className='poll-option-input-container'>
                  <input
                    type='text'
                    placeholder={`Option ${index + 1}`}
                    value={option}
                    onChange={e => updateOption(index, e.target.value)}
                    maxLength={100}
                  />
                  {options.length > 2 && (
                    <button
                      onClick={() => removeOption(index)}
                      className='poll-remove-option-btn'
                      title='Remove option'
                    >
                      <Trash2 size={18} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {options.length < 10 && (
              <button onClick={addOption} className='poll-add-option-btn'>
                <Plus size={18} />
                Add option
              </button>
            )}
          </div>

          {/* Settings */}
          <div className='poll-creator-section poll-settings'>
            <label className='checkbox-container'>
              <input
                type='checkbox'
                checked={allowMultipleAnswers}
                onChange={e => setAllowMultipleAnswers(e.target.checked)}
              />
              <span className='checkmark'></span>
              <span>Allow multiple answers</span>
            </label>

            <label className='checkbox-container'>
              <input
                type='checkbox'
                checked={enableTimeLimit}
                onChange={e => setEnableTimeLimit(e.target.checked)}
              />
              <span className='checkmark'></span>
              <span>Set time limit</span>
            </label>

            {enableTimeLimit && (
              <div className='poll-time-limit-input'>
                <label>Close poll after:</label>
                <div className='poll-time-limit-controls'>
                  <input
                    type='number'
                    min='1'
                    max='168'
                    value={timeLimitHours}
                    onChange={e =>
                      setTimeLimitHours(parseInt(e.target.value) || 1)
                    }
                  />
                  <span>hours</span>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className='poll-creator-footer'>
          <button onClick={onClose} className='poll-cancel-btn'>
            Cancel
          </button>
          <button
            onClick={handleCreate}
            className='poll-create-btn'
            disabled={!canCreate}
          >
            Create Poll
          </button>
        </div>
      </div>
    </div>
  )
}

export default PollCreator
