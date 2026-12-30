import React, { useState, useRef, useEffect } from 'react'
import { Play, Pause } from 'lucide-react'
import './VoiceMemo.css'
import { useDecryptedFile } from '../utils/decryptedFile'
import { NO_WAVEFORM, readWaveform } from '../utils/waveform'
import { Capacitor } from '@capacitor/core'
import { nativeMemo } from '../utils/nativeMemo'

const android = Capacitor.getPlatform() === 'android'

const SPEEDS = [1, 1.5, 2]

export const formatTime = seconds => {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${(whole % 60).toString().padStart(2, '0')}`
}

// Drags on the waveform are not swipes to reply or to open the side menu
const keepSwipe = event => event.stopPropagation()

// Only one memo plays at a time, and none while recording
let playing = null
export const pauseVoiceMemos = () => playing?.pause()

// Play button, waveform and time of a sound file, for sent memos and for a recording before it is sent
export function VoiceMemoPlayback ({ file, duration, autoFocus }) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [waveform, setWaveform] = useState(NO_WAVEFORM)
  const audioRef = useRef(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!android) return
    const audio = nativeMemo(file?.blob, setIsPlaying, setCurrentTime, () => setFailed(true))
    audioRef.current = audio
    setCurrentTime(0)
    setFailed(false)
    return () => {
      audio.pause()
      if (playing === audio) playing = null
    }
  }, [file])
  const length = waveform.duration || duration || 0

  useEffect(() => {
    let active = true
    setWaveform(NO_WAVEFORM)
    if (file) {
      readWaveform(file.blob)
        .then(read => active && setWaveform(read))
        .catch(err => console.error('Failed to read the waveform:', err)) // It still plays
    }
    return () => { active = false }
  }, [file])

  // Kept when the audio loads, which resets playbackRate to defaultPlaybackRate
  useEffect(() => {
    const audio = audioRef.current
    audio.defaultPlaybackRate = audio.playbackRate = speed
  }, [speed, file])

  // Smoother than the audio's own updates, which come 4 times a second
  useEffect(() => {
    if (!isPlaying || android) return
    let frame
    const follow = () => {
      setCurrentTime(audioRef.current.currentTime)
      frame = requestAnimationFrame(follow)
    }
    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [isPlaying])

  const togglePlayback = () => {
    const audio = audioRef.current
    if (android) {
      setFailed(false)
      if (playing !== audio) pauseVoiceMemos()
      playing = audio
    }
    if (audio.paused) audio.play().catch(err => console.error('Failed to play voice memo:', err))
    else audio.pause()
  }

  const seek = event => {
    audioRef.current.currentTime = Number(event.target.value)
    setCurrentTime(audioRef.current.currentTime)
  }

  return (
    <>
      {failed && <span role="alert">Unable to play memo</span>}
      {!android && <audio
        ref={audioRef}
        src={file?.url}
        onPlay={e => {
          if (playing !== e.currentTarget) pauseVoiceMemos()
          playing = e.currentTarget
          setIsPlaying(true)
        }}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setCurrentTime(0)}
      />}
      <button
        onClick={togglePlayback}
        disabled={!file}
        autoFocus={autoFocus}
        className='voice-memo-play-button'
        aria-label={isPlaying ? 'Pause voice memo' : 'Play voice memo'}
      >
        {isPlaying ? <Pause size={18} fill='currentColor' /> : <Play size={18} fill='currentColor' />}
      </button>
      <div className='voice-memo-wave'>
        {waveform.bars.map((level, i) => (
          <span
            key={i}
            className={currentTime > 0 && i / waveform.bars.length < currentTime / length ? 'played' : ''}
            style={{ height: `${level * 100}%` }}
          />
        ))}
        <input
          type='range'
          aria-label='Voice memo position'
          aria-valuetext={`${formatTime(currentTime)} of ${formatTime(length)}`}
          min={0}
          max={length}
          step='any'
          value={Math.min(currentTime, length)}
          disabled={!file || !length}
          onChange={seek}
          onTouchStart={keepSwipe}
          onTouchMove={keepSwipe}
          onTouchEnd={keepSwipe}
        />
      </div>
      <span className='voice-memo-duration'>
        {formatTime(isPlaying || currentTime > 0 ? currentTime : length)}
      </span>
      <button
        className='voice-memo-speed'
        aria-label='Playback speed'
        onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
      >
        {speed}×
      </button>
    </>
  )
}

function VoiceMemoPlayer ({ voiceMemoUrl, duration, isOwnMessage, roomName }) {
  const file = useDecryptedFile(voiceMemoUrl, roomName, 'audio/webm')
  return (
    <div className={`voice-memo-message ${isOwnMessage ? 'own-message' : ''}`}>
      <VoiceMemoPlayback file={file} duration={duration} />
    </div>
  )
}

export default VoiceMemoPlayer
