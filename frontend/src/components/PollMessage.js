import React, { useState, useEffect } from 'react'
import { Check, Lock, BarChart3 } from 'lucide-react'
import Avatar from './Avatar'
import './PollMessage.css'

function PollMessage ({ poll, userId, socket, currentRoom, allUsers }) {
  const [votes, setVotes] = useState(poll.votes || {})
  const [hasVoted, setHasVoted] = useState(false)
  const [selectedOptions, setSelectedOptions] = useState([])

  // Check if poll is closed
  const isPollClosed = poll.expiresAt && new Date(poll.expiresAt) < new Date()

  // Sync votes when poll.votes prop changes (from parent re-render with updated poll_data)
  useEffect(() => {
    if (poll.votes) {
      setVotes(poll.votes)
    }
  }, [poll.votes])

  useEffect(() => {
    // Check if current user has voted
    const userVotes = Object.entries(votes).filter(([_, voters]) =>
      voters.includes(userId)
    )
    if (userVotes.length > 0) {
      setHasVoted(true)
      setSelectedOptions(
        userVotes.map(([optionIndex]) => parseInt(optionIndex))
      )
    }
  }, [votes, userId])

  // Listen for vote updates
  useEffect(() => {
    if (!socket) return

    const handlePollVote = data => {
      console.log('📊 Received poll_vote_update:', data)
      if (data.pollId === poll.id) {
        setVotes(data.votes)
      }
    }

    socket.on('poll_vote_update', handlePollVote)
    return () => {
      socket.off('poll_vote_update', handlePollVote)
    }
  }, [socket, poll.id])

  const handleVote = optionIndex => {
    if (isPollClosed || !socket) return

    let newSelection = []

    if (poll.allowMultipleAnswers) {
      // Toggle selection for multiple answers
      if (selectedOptions.includes(optionIndex)) {
        console.log('Deselecting option', optionIndex)
        newSelection = selectedOptions.filter(i => i !== optionIndex)
      } else {
        console.log('Selecting option', optionIndex)
        newSelection = [...selectedOptions, optionIndex]
      }
    } else {
      // Single answer - replace selection
      newSelection = [optionIndex]
    }

    setSelectedOptions(newSelection)

    // Send vote to server
    console.log('📊 Sending poll_vote:', {
      room: currentRoom,
      pollId: poll.id,
      optionIndices: newSelection,
      userId: userId
    })
    socket.emit('poll_vote', {
      room: currentRoom,
      pollId: poll.id,
      optionIndices: newSelection,
      userId: userId
    })
  }

  const getTotalVotes = () => {
    return Object.values(votes).reduce((sum, voters) => sum + voters.length, 0)
  }

  const getOptionVotes = optionIndex => {
    return votes[optionIndex]?.length || 0
  }

  const getOptionPercentage = optionIndex => {
    const total = getTotalVotes()
    if (total === 0) return 0
    return Math.round((getOptionVotes(optionIndex) / total) * 100)
  }

  const getVoterAvatars = optionIndex => {
    const voters = votes[optionIndex] || []
    return voters
      .slice(0, 3)
      .map(voterId => {
        const user = allUsers.find(u => u.id === voterId)
        return user || null
      })
      .filter(Boolean)
  }

  const totalVotes = getTotalVotes()

  return (
    <div className='poll-message'>
      <div className='poll-header'>
        <BarChart3 size={18} />
        <span className='poll-question'>{poll.question}</span>
      </div>

      <div className='poll-options'>
        {poll.options.map((option, index) => {
          const voteCount = getOptionVotes(index)
          const percentage = getOptionPercentage(index)
          const isSelected = selectedOptions.includes(index)
          const voters = getVoterAvatars(index)

          return (
            <div
              key={index}
              className={`poll-option ${isSelected ? 'selected' : ''} ${
                isPollClosed ? 'closed' : ''
              } ${hasVoted ? 'voted' : ''}`}
              onClick={() => !isPollClosed && handleVote(index)}
            >
              <div className='poll-option-content'>
                <div className='poll-option-left'>
                  {poll.allowMultipleAnswers ? (
                    <div
                      className={`poll-checkbox ${isSelected ? 'checked' : ''}`}
                    >
                      {isSelected && (
                        <Check size={18} className='poll-checkmark' />
                      )}
                    </div>
                  ) : (
                    <div
                      className={`poll-radio ${isSelected ? 'checked' : ''}`}
                    >
                      {isSelected && <div className='poll-radio-dot' />}
                    </div>
                  )}
                  <span className='poll-option-text'>{option}</span>
                </div>

                <div className='poll-option-right'>
                  {hasVoted && (
                    <>
                      {voters.length > 0 && (
                        <div className='poll-voters'>
                          {voters.map((voter, i) => (
                            <div
                              key={i}
                              className='poll-voter-avatar'
                              title={voter.display_name}
                            >
                              <Avatar
                                avatarUrl={voter.avatar_url}
                                username={voter.username}
                                size='tiny'
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      <span className='poll-vote-count'>{voteCount}</span>
                      <span className='poll-percentage'>{percentage}%</span>
                    </>
                  )}
                </div>
              </div>

              {hasVoted && (
                <div className='poll-progress-bar'>
                  <div
                    className='poll-progress-fill'
                    style={{ width: `${percentage}%` }}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className='poll-footer'>
        <span className='poll-total-votes'>
          {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
        </span>
        {isPollClosed && (
          <span className='poll-closed-badge'>
            <Lock size={14} />
            Closed
          </span>
        )}
        {!isPollClosed && poll.expiresAt && (
          <span className='poll-expires'>
            Closes {new Date(poll.expiresAt).toLocaleString()}
          </span>
        )}
        {poll.allowMultipleAnswers && !hasVoted && (
          <span className='poll-hint'>Select one or more</span>
        )}
      </div>
    </div>
  )
}

export default PollMessage
