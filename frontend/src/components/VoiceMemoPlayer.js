import React, { useState, useRef, useEffect } from 'react'
import { Play, Pause, AudioLines } from 'lucide-react'
import './VoiceMemoRecorder.css'
import cryptoService from '../services/crypto'

function VoiceMemoPlayer ({
  voiceMemoUrl,
  duration,
  isOwnMessage,
  isReply = false,
  roomName
}) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [decryptedUrl, setDecryptedUrl] = useState(null)
  const [isDecrypting, setIsDecrypting] = useState(false)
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

  // Decrypt voice memo on mount
  useEffect(() => {
    const decryptAudio = async () => {
      if (!voiceMemoUrl || !roomName || isReply) return

      setIsDecrypting(true)
      try {
        // Determine API URL based on environment
        const isDevelopment = window.location.hostname === 'localhost'
        const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''
        const fullAudioUrl = `${apiBaseUrl}${voiceMemoUrl}`

        // Fetch encrypted audio
        const response = await fetch(fullAudioUrl)
        const encryptedBlob = await response.blob()

        // Decrypt using room key
        const decryptedBlob = await cryptoService.decryptBlob(
          encryptedBlob,
          roomName,
          'audio/webm'
        )

        // Create object URL for decrypted audio
        const url = URL.createObjectURL(decryptedBlob)
        setDecryptedUrl(url)
      } catch (error) {
        console.error('Failed to decrypt voice memo:', error)
      } finally {
        setIsDecrypting(false)
      }
    }

    decryptAudio()

    // Cleanup object URL on unmount
    return () => {
      if (decryptedUrl) {
        URL.revokeObjectURL(decryptedUrl)
      }
    }
  }, [voiceMemoUrl, roomName, isReply])

  // Determine API URL based on environment (for replies only)
  const isDevelopment = window.location.hostname === 'localhost'
  const apiBaseUrl = isDevelopment ? 'http://localhost:8000' : ''
  const fullAudioUrl = isReply ? `${apiBaseUrl}${voiceMemoUrl}` : decryptedUrl

  return (
    <div className={`voice-memo-message ${isOwnMessage ? 'own-message' : ''}`}>
      {!isReply && (
        <audio
          ref={audioRef}
          src={fullAudioUrl}
          onTimeUpdate={handleTimeUpdate}
          onEnded={handleEnded}
        />
      )}
      <button
        {...(!isReply && { onClick: () => togglePlayback() })}
        className='voice-memo-play-button'
      >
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
      </div>
      <AudioLines size={20} style={{ verticalAlign: 'middle' }} />
    </div>
  )
}

export default VoiceMemoPlayer
