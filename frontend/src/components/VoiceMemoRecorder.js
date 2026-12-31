import React, { useState, useRef, useEffect } from 'react'
import { LoaderCircle, Mic, Pause, Send, Square, Trash2 } from 'lucide-react'
import { VoiceMemoPlayback, formatTime, pauseVoiceMemos } from './VoiceMemoPlayer'
import { loudness } from '../utils/waveform'
import './VoiceMemo.css'

// Takes the place of the message bar from the first second until the memo is sent or deleted.
// Hidden while another chat is open.
function VoiceMemoRecorder ({ hidden, onSend, onClose, onError }) {
  const [started, setStarted] = useState(false)
  const [paused, setPaused] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [levels, setLevels] = useState([])
  const [memo, setMemo] = useState(null) // { blob, url } once recorded
  const [sending, setSending] = useState(false)
  const recorderRef = useRef(null)

  useEffect(() => {
    let closed = false
    let stream, timer, url
    const context = new AudioContext()
    const release = () => {
      clearInterval(timer)
      stream?.getTracks().forEach(track => track.stop())
      if (context.state !== 'closed') context.close()
    }

    const record = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (closed) return release()
      pauseVoiceMemos()
      const analyser = context.createAnalyser()
      context.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)

      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' })
      const chunks = []
      recorder.ondataavailable = event => chunks.push(event.data)
      // Also when the microphone is unplugged
      recorder.onstop = () => {
        release()
        if (closed) return
        const blob = new Blob(chunks, { type: 'audio/webm' })
        url = URL.createObjectURL(blob)
        setMemo({ blob, url })
      }
      recorder.start()
      recorderRef.current = recorder
      setStarted(true)

      let recorded = 0
      let last = performance.now()
      timer = setInterval(() => {
        const now = performance.now()
        const passed = now - last
        last = now
        if (recorder.state === 'paused') return
        recorded += passed
        analyser.getFloatTimeDomainData(samples)
        const level = Math.min(1, loudness(samples) * 5) // Normal speech is around 0.1
        setLevels(levels => [...levels.slice(-199), level])
        setSeconds(recorded / 1000)
      }, 80)
    }

    record().catch(err => {
      release()
      if (closed) return
      console.error('Failed to start recording:', err)
      onError(err.name === 'NotSupportedError'
        ? 'This browser cannot record voice memos'
        : 'Could not access the microphone. Please check its permission.')
      onClose()
    })

    return () => {
      closed = true
      stop()
      release()
      URL.revokeObjectURL(url)
    }
  }, [])

  const stop = () => {
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
  }

  const togglePause = () => {
    const recorder = recorderRef.current
    if (recorder.state === 'recording') recorder.pause()
    else if (recorder.state === 'paused') {
      pauseVoiceMemos()
      recorder.resume()
    }
    setPaused(recorder.state === 'paused')
  }

  // Opening another chat stops the recording. It waits here to be sent or deleted.
  useEffect(() => {
    if (!hidden) return
    if (!recorderRef.current) return onClose()
    stop()
    pauseVoiceMemos()
  }, [hidden])

  const send = async () => {
    setSending(true)
    if (!memo) return stop() // Sent below, once the recording is ready
    if (await onSend(memo.blob, Math.max(1, Math.floor(seconds)))) onClose()
    else setSending(false) // Keep the recording to try again
  }

  useEffect(() => {
    if (!memo || !sending) return
    if (hidden) setSending(false)
    else send()
  }, [memo])

  return (
    <div className='voice-memo-bar' role='group' aria-label='Voice memo' hidden={hidden}>
      <button
        className='voice-memo-delete'
        onClick={onClose}
        disabled={sending}
        title='Delete recording'
        aria-label='Delete recording'
      >
        <Trash2 size={20} />
      </button>

      <div className='voice-memo-track'>
        {memo ? (
          <VoiceMemoPlayback file={memo} duration={seconds} autoFocus />
        ) : (
          <>
            <button
              className='voice-memo-pause'
              onClick={togglePause}
              disabled={!started || sending}
              title={paused ? 'Resume recording' : 'Pause recording'}
              aria-label={paused ? 'Resume recording' : 'Pause recording'}
            >
              {paused ? <Mic size={18} /> : <Pause size={18} fill='currentColor' />}
            </button>
            <button
              className='voice-memo-stop'
              onClick={stop}
              autoFocus
              title='Stop recording'
              aria-label='Stop recording'
            >
              <Square size={16} fill='currentColor' />
            </button>
            <div className='voice-memo-live' aria-hidden='true'>
              {levels.map((level, i) => <span key={i} style={{ height: `${level * 100}%` }} />)}
            </div>
            <span className={`voice-memo-duration ${started ? 'recording' : ''} ${paused ? 'paused' : ''}`}>{formatTime(seconds)}</span>
          </>
        )}
      </div>

      <button
        className='send-button'
        onClick={send}
        disabled={!started || sending}
        title='Send voice memo'
        aria-label={sending ? 'Sending voice memo' : 'Send voice memo'}
      >
        {sending ? <LoaderCircle className='spinning' size={20} /> : <Send size={20} />}
      </button>
    </div>
  )
}

export default VoiceMemoRecorder
