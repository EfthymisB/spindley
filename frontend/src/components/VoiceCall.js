import { getIceServers } from '../services/api'
import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import Peer from 'simple-peer'
import { Phone, PhoneOff, PhoneIncoming } from 'lucide-react'
import './VoiceCall.css'

const VoiceCall = forwardRef(({ socket, username, userId }, ref) => {
  const [inCall, setInCall] = useState(false)
  const [incomingCall, setIncomingCall] = useState(null)
  const [callStatus, setCallStatus] = useState('')

  const callRequestedRef = useRef(null)
  const callReceivedRef = useRef(null)
  const callDeclinedRef = useRef(null)

  const peerRef = useRef(null)
  const streamRef = useRef(null)
  const requestId = useRef(0)
  const userAudio = useRef(null)
  const callTimeoutRef = useRef(null)
  const remoteSidRef = useRef(null)
  const hasTimedOutRef = useRef(false)
  const CALL_TIMEOUT_MS = 15000

  useEffect(() => {
    callRequestedRef.current = new Audio('/audio/call_requested.mp3')
    callRequestedRef.current.volume = 0.5
    callRequestedRef.current.loop = true

    callReceivedRef.current = new Audio('/audio/call_received.mp3')
    callReceivedRef.current.volume = 0.5
    callReceivedRef.current.loop = true

    callDeclinedRef.current = new Audio('/audio/call_declined.mp3')
    callDeclinedRef.current.volume = 0.5
  }, [])

  const playSound = ref => {
    if (ref.current) {
      ref.current.currentTime = 0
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
      ref.current.currentTime = 0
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
    socket.on('call_failed', terminate)
    socket.on('disconnect', terminate)
    socket.on('incoming_call', data => {
      console.log('📞 Incoming call from:', data.from_username)
      hasTimedOutRef.current = false
      playSound(callReceivedRef)
      setIncomingCall(data)

      callTimeoutRef.current = setTimeout(() => {
        console.log('⏱️ Call timed out on receiver side')

        if (hasTimedOutRef.current) {
          console.log('Already timed out, skipping')
          return
        }

        hasTimedOutRef.current = true
        stopAllSounds()

        socket.emit('call_missed', {
          from_username: data.from_username,
          to_username: username,
          from_sid: data.from_sid
        })

        socket.emit('call_declined', {
          target_sid: data.from_sid,
          username: username
        })

        setIncomingCall(null)
      }, CALL_TIMEOUT_MS)
    })

    socket.on('call_accepted', data => {
      console.log('✅ Call accepted')
      stopAllSounds()
      clearTimeout(callTimeoutRef.current)
      hasTimedOutRef.current = false
      setCallStatus('connecting')

      remoteSidRef.current = data.from_sid

      if (peerRef.current) {
        peerRef.current.signal(data.signal)
      }
    })

    socket.on('call_declined', data => {
      console.log('❌ Call declined by:', data.username)

      if (hasTimedOutRef.current) {
        console.log('Call already timed out, ignoring decline event')
        return
      }

      stopAllSounds()
      clearTimeout(callTimeoutRef.current)
      hasTimedOutRef.current = false
      setCallStatus('')
      setInCall(false)
      setIncomingCall(null)

      playSound(callDeclinedRef)
      alert(`${data.username} declined your call`)
      cleanup()
    })

    socket.on('call_missed', data => {
      console.log('📵 Call was missed by:', data.username)

      if (hasTimedOutRef.current) {
        console.log('Call already timed out locally, ignoring missed event')
        return
      }

      stopAllSounds()
      clearTimeout(callTimeoutRef.current)
      hasTimedOutRef.current = false
      setCallStatus('')
      setInCall(false)
      setIncomingCall(null)

      playSound(callDeclinedRef)
      alert(`${data.username} didn't answer`)
      cleanup()
    })

    socket.on('call_ended', () => {
      console.log('📴 Call ended by other party')
      stopAllSounds()
      clearTimeout(callTimeoutRef.current)
      hasTimedOutRef.current = false
      endCall(false)
    })

    return () => {
      socket.off('call_failed', terminate)
      socket.off('disconnect', terminate)
      cleanup()
      socket.off('incoming_call')
      socket.off('call_accepted')
      socket.off('call_declined')
      socket.off('call_missed')
      socket.off('call_ended')

      stopAllSounds()

      if (callTimeoutRef.current) {
        clearTimeout(callTimeoutRef.current)
      }
    }
  }, [socket, username])

  const cleanup = () => {
    requestId.current++
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    if (peerRef.current) {
      peerRef.current.destroy()
      peerRef.current = null
    }
    if (userAudio.current && userAudio.current.srcObject) {
      userAudio.current.srcObject.getTracks().forEach(track => track.stop())
    }
    remoteSidRef.current = null
  }

  const startCall = async targetUsername => {
    if (!targetUsername || !targetUsername.trim()) {
      console.error('No target username provided')
      return
    }

    try {
      setCallStatus('ringing')
      hasTimedOutRef.current = false
      playSound(callRequestedRef)

      const attempt = ++requestId.current
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      const iceServers = await getIceServers()

      if (attempt !== requestId.current || !socket.connected) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      streamRef.current = stream
      if (userAudio.current) {
        userAudio.current.srcObject = stream
      }

      const peer = new Peer({
        initiator: true,
        trickle: false,
        stream: stream,
        config: {
          iceServers
        }
      })

      peer.on('signal', signal => {
        console.log('📡 Sending signal to', targetUsername)
        socket.emit('call_user', {
          target_username: targetUsername,
          signal: signal
        })
      })

      peer.on('stream', remoteStream => {
        console.log('📡 Received remote stream')
        stopAllSounds()
        setCallStatus('connected')
        const audio = new Audio()
        audio.srcObject = remoteStream
        audio.play()
      })

      peer.on('error', err => {
        console.error('Peer error:', err)
        endCall()
      })

      peerRef.current = peer
      setInCall(true)
    } catch (err) {
      console.error('Failed to start call:', err)
      stopAllSounds()
      setCallStatus('')
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const acceptCall = async () => {
    // Stops the ringing on our other devices straight away
    socket.emit('answer_call', { target_sid: incomingCall.from_sid })
    stopAllSounds()
    clearTimeout(callTimeoutRef.current)
    hasTimedOutRef.current = false

    // Play sound on user interaction (this will work)
    playSound(callReceivedRef)
    setTimeout(() => stopSound(callReceivedRef), 100)

    try {
      const attempt = ++requestId.current
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      const iceServers = await getIceServers()

      if (attempt !== requestId.current || !socket.connected) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      streamRef.current = stream
      if (userAudio.current) {
        userAudio.current.srcObject = stream
      }

      const peer = new Peer({
        initiator: false,
        trickle: false,
        stream: stream,
        config: {
          iceServers
        }
      })

      peer.on('signal', signal => {
        console.log('📡 Sending answer signal')
        socket.emit('accept_call', {
          target_sid: incomingCall.from_sid,
          signal: signal
        })
      })

      peer.on('stream', remoteStream => {
        console.log('📡 Received remote stream')
        setCallStatus('connected')
        const audio = new Audio()
        audio.srcObject = remoteStream
        audio.play()
      })

      peer.on('error', err => {
        console.error('Peer error:', err)
        endCall()
      })

      peer.signal(incomingCall.signal)
      peerRef.current = peer

      remoteSidRef.current = incomingCall.from_sid

      setInCall(true)
      setIncomingCall(null)
    } catch (err) {
      console.error('Failed to accept call:', err)
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const declineCall = () => {
    stopAllSounds()
    clearTimeout(callTimeoutRef.current)
    hasTimedOutRef.current = false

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
    clearTimeout(callTimeoutRef.current)
    hasTimedOutRef.current = false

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

      {incomingCall && !inCall && (
        <div className='incoming-call' role='alert'>
          <PhoneIncoming size={20} className='ringing-icon' />

          <p>{incomingCall.from_username} is calling...</p>
          <div className='call-actions'>
            <button onClick={acceptCall} className='accept-button' title='Answer'>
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
            {callStatus === 'ringing' && 'Calling...'}
            {callStatus === 'connecting' && 'Connecting...'}
            {callStatus === 'connected' && 'In call'}
          </p>
          <button onClick={endCall} className='end-call-button' title='Hang up'>
            <PhoneOff size={16} style={{ verticalAlign: 'middle' }} />
          </button>
        </div>
      )}
    </div>
  )
})

export default VoiceCall
