import React, { useState, useRef, useEffect } from 'react'
import { Mic, Square, Play, Pause, Send, Upload, X } from 'lucide-react'
import './VoiceMemoRecorder.css'

function VoiceMemoRecorder ({ onSend, disabled }) {
  const [isRecording, setIsRecording] = useState(false)
  const [recordingTime, setRecordingTime] = useState(0)
  const [audioURL, setAudioURL] = useState(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [sending, setSending] = useState(false)

  const mediaRecorderRef = useRef(null)
  const audioChunksRef = useRef([])
  const timerRef = useRef(null)
  const audioRef = useRef(null)

  useEffect(() => {
    return () => {
      // Cleanup
      if (timerRef.current) {
        clearInterval(timerRef.current)
      }
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        mediaRecorderRef.current.stop()
      }
    }
  }, [])

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })

      mediaRecorderRef.current = new MediaRecorder(stream, {
        mimeType: 'audio/webm;codecs=opus'
      })

      audioChunksRef.current = []

      mediaRecorderRef.current.ondataavailable = event => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data)
        }
      }

      mediaRecorderRef.current.onstop = () => {
        const audioBlob = new Blob(audioChunksRef.current, {
          type: 'audio/webm'
        })
        const url = URL.createObjectURL(audioBlob)
        setAudioURL(url)

        // Stop all tracks
        stream.getTracks().forEach(track => track.stop())
      }

      mediaRecorderRef.current.start()
      setIsRecording(true)
      setRecordingTime(0)

      // Start timer
      timerRef.current = setInterval(() => {
        setRecordingTime(prev => prev + 1)
      }, 1000)
    } catch (err) {
      console.error('Failed to start recording:', err)
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const stopRecording = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop()
      setIsRecording(false)

      if (timerRef.current) {
        clearInterval(timerRef.current)
      }
    }
  }

  const cancelRecording = () => {
    stopRecording()
    setAudioURL(null)
    setRecordingTime(0)
  }

  const sendVoiceMemo = async () => {
    if (!audioURL || sending) return

    setSending(true)
    const sent = await onSend(
      new Blob(audioChunksRef.current, { type: 'audio/webm' }),
      recordingTime
    )
    setSending(false)
    if (!sent) return // Keep the recording to try again

    // Reset
    setAudioURL(null)
    setRecordingTime(0)
  }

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

  const formatTime = seconds => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  if (audioURL) {
    // Preview mode
    return (
      <div className='voice-memo-preview'>
        <audio
          ref={audioRef}
          src={audioURL}
          onEnded={() => setIsPlaying(false)}
        />
        <button onClick={togglePlayback} className='play-button'>
          {isPlaying ? (
            <Pause size={18} style={{ verticalAlign: 'middle' }} />
          ) : (
            <Play size={18} style={{ verticalAlign: 'middle' }} />
          )}
        </button>
        <span className='duration'>{formatTime(recordingTime)}</span>
        <button
          onClick={sendVoiceMemo}
          disabled={sending}
          className='send-memo-button'
          aria-label={sending ? 'Sending voice memo' : 'Send voice memo'}
        >
          {sending ? (
            <Upload className='spinning' size={18} style={{ verticalAlign: 'middle' }} />
          ) : (
            <Send size={18} style={{ verticalAlign: 'middle' }} />
          )}
        </button>
        <button onClick={cancelRecording} disabled={sending} className='cancel-button'>
          <X size={18} style={{ verticalAlign: 'middle' }} />
        </button>
      </div>
    )
  }

  if (isRecording) {
    // Recording mode
    return (
      <div className='voice-memo-recording'>
        <div className='recording-indicator'>
          <span className='recording-dot'></span>
          <span className='recording-time'>{formatTime(recordingTime)}</span>
        </div>
        <button onClick={stopRecording} className='stop-button'>
          <Square size={18} style={{ verticalAlign: 'middle' }} />
        </button>
        <button onClick={cancelRecording} className='cancel-button'>
          <X size={18} style={{ verticalAlign: 'middle' }} />
        </button>
      </div>
    )
  }

  // Start button
  return (
    <div className='input-action voice-memo-button-container'>
      <button
        onClick={startRecording}
        disabled={disabled}
        className='voice-memo-button'
        title='Record voice memo'
      >
        <Mic size={18} style={{ verticalAlign: 'middle' }} />
      </button>
    </div>
  )
}

export default VoiceMemoRecorder
