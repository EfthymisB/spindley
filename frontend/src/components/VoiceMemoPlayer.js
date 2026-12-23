import React, { useState, useRef, useEffect } from 'react'
import { Play, Pause } from 'lucide-react'
import './VoiceMemoRecorder.css'
import { useDecryptedFile } from '../utils/decryptedFile'

const SPEEDS = [1, 1.5, 2]

const formatTime = seconds => {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${(whole % 60).toString().padStart(2, '0')}`
}

// Drags on the timeline are not swipes to reply or to open the side menu
const keepSwipe = event => event.stopPropagation()

function VoiceMemoPlayer ({
  voiceMemoUrl,
  duration,
  isOwnMessage,
  isReply = false,
  roomName
}) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [speed, setSpeed] = useState(1)
  const audioRef = useRef(null)
  const file = useDecryptedFile(isReply ? null : voiceMemoUrl, roomName, 'audio/webm')

  // Kept when the audio loads, which resets playbackRate to defaultPlaybackRate
  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.defaultPlaybackRate = audio.playbackRate = speed
  }, [speed, file])

  const togglePlayback = () => {
    const audio = audioRef.current
    if (audio.paused) audio.play().catch(err => console.error('Failed to play voice memo:', err))
    else audio.pause()
  }

  const seek = event => {
    audioRef.current.currentTime = Number(event.target.value)
    setCurrentTime(audioRef.current.currentTime)
  }

  return (
    <div className={`voice-memo-message ${isOwnMessage ? 'own-message' : ''}`}>
      {!isReply && (
        <audio
          ref={audioRef}
          src={file?.url}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={e => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => setCurrentTime(0)}
        />
      )}
      <button
        {...(!isReply && { onClick: togglePlayback, disabled: !file })}
        className='voice-memo-play-button'
        aria-label={isPlaying ? 'Pause voice memo' : 'Play voice memo'}
      >
        {isPlaying ? (
          <Pause size={20} style={{ verticalAlign: 'middle' }} />
        ) : (
          <Play size={20} style={{ verticalAlign: 'middle' }} />
        )}
      </button>
      {!isReply && (
        <input
          type='range'
          className='voice-memo-timeline'
          aria-label='Voice memo position'
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(currentTime, duration || 0)}
          disabled={!file || !duration}
          onChange={seek}
          onTouchStart={keepSwipe}
          onTouchMove={keepSwipe}
          onTouchEnd={keepSwipe}
        />
      )}
      <div className='voice-memo-info'>
        <span className='voice-memo-duration'>
          {formatTime(isPlaying || currentTime > 0 ? currentTime : duration || 0)}
        </span>
      </div>
      {!isReply && (
        <button
          className='voice-memo-speed'
          aria-label='Playback speed'
          onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
        >
          {speed}×
        </button>
      )}
    </div>
  )
}

export default VoiceMemoPlayer
