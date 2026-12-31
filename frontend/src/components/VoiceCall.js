import { getIceServers } from '../services/api'
import { chosenConstraints, replaceDevice, useOutput } from '../utils/callDevices'
import { alertAudio } from '../utils/alertAudio'
import { holdCall, onCallAction, releaseCall } from '../utils/calls'
import { DeviceMenu } from './CallMenu'
import CallTimer from './CallTimer'
import { useName } from '../utils/people'
import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import Peer from 'simple-peer'
import { ChevronDown, Phone, PhoneOff, PhoneIncoming, Volume2, VolumeX } from 'lucide-react'
import './VoiceCall.css'

const VoiceCall = forwardRef(({ socket, username, onPeerChange, output, silent }, ref) => {
  const name = useName()
  // For the socket handlers, which stay the same during a call
  const latest = useRef({})
  const [inCall, setInCall] = useState(false)
  const [incomingCall, setIncomingCall] = useState(null)
  const [callStatus, setCallStatus] = useState('')
  const [peerName, setPeerName] = useState(null)
  const [connectedAt, setConnectedAt] = useState(null)
  // Silences the other person on this device only
  const [peerMuted, setPeerMuted] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [switching, setSwitching] = useState(false)

  const callRequestedRef = useRef(null)
  const callReceivedRef = useRef(null)
  const callDeclinedRef = useRef(null)

  const peerRef = useRef(null)
  const pendingSignals = useRef([])
  const streamRef = useRef(null)
  const requestId = useRef(0)
  const userAudio = useRef(null)
  const remoteAudio = useRef(null)
  const remoteSidRef = useRef(null)
  // The call that was answered from the notification of a phone
  const answeredRef = useRef(null)

  useEffect(() => {
    callRequestedRef.current = alertAudio('call_requested')
    callReceivedRef.current = alertAudio('call_received')
    callDeclinedRef.current = alertAudio('call_declined')
  }, [])

  useEffect(() => onPeerChange(peerName), [peerName])
  useOutput(remoteAudio, output.id)

  useEffect(() => {
    if (!menuOpen) return
    const close = e => !e.target.closest('.active-call') && setMenuOpen(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menuOpen])

  const playSound = ref => {
    if (ref.current) {
      ref.current
        .play()
        .catch(err =>
          console.log('Audio play blocked by browser:', err.message)
        )
    }
  }

  const stopSound = ref => {
    if (ref.current) {
      ref.current.pause()
    }
  }
  const stopAllSounds = () => {
    stopSound(callRequestedRef)
    stopSound(callReceivedRef)
    stopSound(callDeclinedRef)
  }

  useEffect(() => {
    if (!socket) return

    const terminate = () => endCall(false)
    const failed = ({ reason }) => {
      const called = latest.current.name(latest.current.peerName)
      endCall(false)
      alert(reason === 'Busy'
        ? `${called} is in another call`
        : `${called} can't be reached right now`)
    }
    socket.on('call_failed', failed)
    socket.on('disconnect', terminate)
    socket.on('incoming_call', data => {
      console.log('📞 Incoming call from:', data.from_username)
      pendingSignals.current = []
      if (data.id && data.id === answeredRef.current) {
        latest.current.acceptCall(data)
        return
      }
      if (!latest.current.silent()) playSound(callReceivedRef)
      setIncomingCall(data)
    })

    // Connection details keep arriving after the call itself. Hold them until we answer.
    socket.on('direct_signal', ({ signal }) => {
      if (peerRef.current?.destroyed) return // Closed by itself just before the call ends
      if (peerRef.current) peerRef.current.signal(signal)
      else pendingSignals.current.push(signal)
    })

    socket.on('call_accepted', data => {
      console.log('✅ Call accepted')
      stopAllSounds()
      setCallStatus('connecting')

      remoteSidRef.current = data.from_sid

      if (peerRef.current && !peerRef.current.destroyed) {
        peerRef.current.signal(data.signal)
      }
    })

    socket.on('call_declined', data => {
      console.log('❌ Call declined by:', data.username)

      stopAllSounds()
      setCallStatus('')
      setInCall(false)
      setIncomingCall(null)

      playSound(callDeclinedRef)
      alert(`${latest.current.name(data.username)} declined your call`)
      cleanup()
    })

    socket.on('call_missed', data => {
      console.log('📵 Call was missed by:', data.username)

      stopAllSounds()
      setCallStatus('')
      setInCall(false)
      setIncomingCall(null)

      playSound(callDeclinedRef)
      alert(`${latest.current.name(data.username)} didn't answer`)
      cleanup()
    })

    socket.on('call_ended', () => {
      console.log('📴 Call ended by other party')
      stopAllSounds()
      endCall(false)
    })

    return () => {
      socket.off('call_failed', failed)
      socket.off('disconnect', terminate)
      cleanup()
      socket.off('incoming_call')
      socket.off('direct_signal')
      socket.off('call_accepted')
      socket.off('call_declined')
      socket.off('call_missed')
      socket.off('call_ended')

      stopAllSounds()
    }
  }, [socket, username])

  useEffect(() => {
    if (!socket) return
    return onCallAction('opened', ({ id, answer }) => {
      if (answer) answeredRef.current = id
      if (latest.current.incomingCall?.id === id) {
        if (answer) latest.current.acceptCall(latest.current.incomingCall)
        return
      }
      // The connection can be dead without the app knowing. The server rings a new one
      socket.disconnect().connect()
    })
  }, [socket])

  useEffect(() => onCallAction('hangup', () => latest.current.inCall && endCall()), [socket])

  const cleanup = () => {
    requestId.current++
    releaseCall('direct')
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    if (peerRef.current) {
      peerRef.current.destroy()
      peerRef.current = null
    }
    if (userAudio.current && userAudio.current.srcObject) {
      userAudio.current.srcObject.getTracks().forEach(track => track.stop())
    }
    if (remoteAudio.current) remoteAudio.current.srcObject = null
    setPeerMuted(false)
    setMenuOpen(false)
    remoteSidRef.current = null
    pendingSignals.current = []
    setPeerName(null)
    setConnectedAt(null)
  }

  const playRemote = stream => {
    remoteAudio.current.srcObject = stream
    remoteAudio.current.play().catch(err => console.error('Failed to play call:', err))
  }

  const switchMicrophone = async deviceId => {
    const attempt = requestId.current
    setSwitching(true)
    try {
      const track = await replaceDevice(streamRef.current.getAudioTracks()[0], deviceId)
      if (attempt !== requestId.current) return track.stop()
      streamRef.current = new MediaStream([track])
      const sender = peerRef.current?._pc?.getSenders().find(s => s.track?.kind === 'audio')
      await sender?.replaceTrack(track)
    } catch (err) {
      console.error('Failed to switch device:', err)
    } finally {
      setSwitching(false)
    }
  }

  const startCall = async targetUsername => {
    if (!targetUsername || !targetUsername.trim()) {
      console.error('No target username provided')
      return
    }

    try {
      setCallStatus('ringing')
      setPeerName(targetUsername)
      setInCall(true)
      playSound(callRequestedRef)

      const attempt = ++requestId.current
      const [stream, iceServers] = await Promise.all([
        chosenConstraints('audio').then(audio =>
          navigator.mediaDevices.getUserMedia({ audio })
        ),
        getIceServers()
      ])

      if (attempt !== requestId.current || !socket.connected) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      streamRef.current = stream
      holdCall('direct')
      if (userAudio.current) {
        userAudio.current.srcObject = stream
      }

      const peer = new Peer({
        initiator: true,
        stream: stream,
        config: {
          iceServers
        }
      })

      // Ring with the first signal. Waiting for all of them took up to 5 seconds.
      let ringing = false
      peer.on('signal', signal => {
        if (ringing) return socket.emit('direct_signal', { signal })
        ringing = true
        socket.emit('call_user', {
          target_username: targetUsername,
          signal: signal
        })
      })

      peer.on('stream', remoteStream => {
        console.log('📡 Received remote stream')
        stopAllSounds()
        playRemote(remoteStream)
      })

      peer.on('connect', () => {
        setCallStatus('connected')
        setConnectedAt(Date.now())
      })

      peer.on('error', err => {
        console.error('Peer error:', err)
        endCall()
      })

      peerRef.current = peer
    } catch (err) {
      console.error('Failed to start call:', err)
      stopAllSounds()
      setCallStatus('')
      setInCall(false)
      setPeerName(null)
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const acceptCall = async incomingCall => {
    // Stops the ringing on our other devices straight away
    socket.emit('answer_call', { target_sid: incomingCall.from_sid })
    stopAllSounds()

    // Play sound on user interaction (this will work)
    playSound(callReceivedRef)
    setTimeout(() => stopSound(callReceivedRef), 100)

    setCallStatus('connecting')
    setPeerName(incomingCall.from_username)
    setInCall(true)
    try {
      const attempt = ++requestId.current
      const [stream, iceServers] = await Promise.all([
        chosenConstraints('audio').then(audio =>
          navigator.mediaDevices.getUserMedia({ audio })
        ),
        getIceServers()
      ])

      if (attempt !== requestId.current || !socket.connected) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      streamRef.current = stream
      holdCall('direct')
      if (userAudio.current) {
        userAudio.current.srcObject = stream
      }

      const peer = new Peer({
        initiator: false,
        stream: stream,
        config: {
          iceServers
        }
      })

      let answered = false
      peer.on('signal', signal => {
        socket.emit(answered ? 'direct_signal' : 'accept_call', {
          target_sid: incomingCall.from_sid,
          signal: signal
        })
        answered = true
      })

      peer.on('stream', remoteStream => {
        console.log('📡 Received remote stream')
        playRemote(remoteStream)
      })

      peer.on('connect', () => {
        setCallStatus('connected')
        setConnectedAt(Date.now())
      })

      peer.on('error', err => {
        console.error('Peer error:', err)
        endCall()
      })

      peer.signal(incomingCall.signal)
      pendingSignals.current.forEach(signal => peer.signal(signal))
      pendingSignals.current = []
      peerRef.current = peer

      remoteSidRef.current = incomingCall.from_sid

      setIncomingCall(null)
    } catch (err) {
      console.error('Failed to accept call:', err)
      remoteSidRef.current = incomingCall.from_sid
      endCall()
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const declineCall = () => {
    stopAllSounds()

    if (incomingCall) {
      socket.emit('call_declined', {
        target_sid: incomingCall.from_sid,
        username: username
      })
    }

    setIncomingCall(null)
  }

  const endCall = (notifyOther = true) => {
    stopAllSounds()

    if (notifyOther && socket.connected) {
      socket.emit('call_ended', {
        target_sid: remoteSidRef.current
      })
    }

    cleanup()
    setInCall(false)
    setCallStatus('')
    setIncomingCall(null)
  }

  latest.current = { name, silent, peerName, inCall, incomingCall, acceptCall }

  useImperativeHandle(
    ref,
    () => ({
      startCall
    }),
    []
  )

  return (
    <div className='voice-call'>
      <audio ref={userAudio} muted />
      <audio ref={remoteAudio} muted={peerMuted} />

      {incomingCall && !inCall && (
        <div className='incoming-call' role='alert'>
          <PhoneIncoming size={20} className='ringing-icon' />

          <p>{name(incomingCall.from_username)} is calling...</p>
          <div className='call-actions'>
            <button onClick={() => acceptCall(incomingCall)} className='accept-button' title='Answer'>
              <Phone size={16} />
            </button>
            <button onClick={declineCall} className='decline-button' title='Decline'>
              <PhoneOff size={16} />
            </button>
          </div>
        </div>
      )}

      {inCall && (
        <div className='active-call'>
          <Phone
            size={20}
            style={{ verticalAlign: 'middle' }}
            className={`call-icon-active ${
              callStatus === 'ringing' ? 'ringing' : ''
            }`}
          />
          <p>
            {callStatus === 'ringing' && `Calling ${name(peerName)}...`}
            {callStatus === 'connecting' && `Connecting to ${name(peerName)}...`}
            {callStatus === 'connected' && (
              <><CallTimer since={connectedAt} /> · {name(peerName)}</>
            )}
          </p>
          {callStatus === 'connected' && (
            <>
              <button
                onClick={() => setPeerMuted(!peerMuted)}
                className={`call-option ${peerMuted ? 'disabled' : ''}`}
                title={peerMuted ? `Unmute ${name(peerName)} for me` : `Mute ${name(peerName)} for me`}
              >
                {peerMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
              <button
                onClick={() => setMenuOpen(!menuOpen)}
                className='call-option'
                disabled={switching}
                aria-expanded={menuOpen}
                title='Choose microphone and sound output'
              >
                <ChevronDown size={18} />
              </button>
            </>
          )}
          {menuOpen && (
            <DeviceMenu
              track={streamRef.current?.getAudioTracks()[0]}
              onChoose={switchMicrophone}
              output={output}
              onClose={() => setMenuOpen(false)}
            />
          )}
          <button onClick={endCall} className='end-call-button' title='Hang up'>
            <PhoneOff size={16} style={{ verticalAlign: 'middle' }} />
          </button>
        </div>
      )}
    </div>
  )
})

export default VoiceCall
