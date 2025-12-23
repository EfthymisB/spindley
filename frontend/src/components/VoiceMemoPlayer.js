import React, { useState, useRef } from 'react'
import { Play, Pause, AudioLines } from 'lucide-react'
import './VoiceMemoRecorder.css'

function VoiceMemoPlayer ({ voiceMemoUrl, duration, isOwnMessage }) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const audioRef = useRef(null)

  const togglePlayback = () => {
    if (audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause()
      } else {
        audioRef.current.play()
      }
      setIsPlaying(!isPlaying)
    }
  }

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      setCurrentTime(Math.floor(audioRef.current.currentTime))
    }
  }

  const handleEnded = () => {
    setIsPlaying(false)
    setCurrentTime(0)
  }

  const formatTime = seconds => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  // Determine API URL based on environment
  const isDevelopment = window.location.hostname === 'localhost'
  const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''
  const fullAudioUrl = `${apiBaseUrl}${voiceMemoUrl}`

  return (
    <div className={`voice-memo-message ${isOwnMessage ? 'own-message' : ''}`}>
      <audio
        ref={audioRef}
        src={fullAudioUrl}
        onTimeUpdate={handleTimeUpdate}
        onEnded={handleEnded}
      />
      <button onClick={togglePlayback} className='voice-memo-play-button'>
        {isPlaying ? (
          <Pause size={20} style={{ verticalAlign: 'middle' }} />
        ) : (
          <Play size={20} style={{ verticalAlign: 'middle' }} />
        )}
      </button>
      <div className='voice-memo-info'>
        <span className='voice-memo-duration'>
          {isPlaying ? formatTime(currentTime) : formatTime(duration || 0)}
        </span>
        {/* <div className='voice-memo-waveform'>
          <div className='waveform-bar'></div>
          <div className='waveform-bar'></div>
          <div className='waveform-bar'></div>
          <div className='waveform-bar'></div>
          <div className='waveform-bar'></div>
          <div className='waveform-bar'></div>
        </div> */}
      </div>
      <AudioLines size={20} style={{ verticalAlign: 'middle' }} />
    </div>
  )
}

export default VoiceMemoPlayer
