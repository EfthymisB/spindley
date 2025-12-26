import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import Peer from 'simple-peer'
import {
  Phone,
  PhoneOff,
  PhoneOutgoing,
  PhoneMissed,
  PhoneIncoming
} from 'lucide-react'
import './VoiceCall.css'

const VoiceCall = forwardRef(({ socket, username, userId }, ref) => {
  const [inCall, setInCall] = useState(false)
  const [incomingCall, setIncomingCall] = useState(null)
  const [targetUser, setTargetUser] = useState('')
  const [callStatus, setCallStatus] = useState('')

  const callRequestedRef = useRef(null)
  const callReceivedRef = useRef(null)
  const callDeclinedRef = useRef(null)

  const peerRef = useRef(null)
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

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })

      if (userAudio.current) {
        userAudio.current.srcObject = stream
      }

      const peer = new Peer({
        initiator: true,
        trickle: false,
        stream: stream,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
          ]
        }
      })

      peer.on('signal', signal => {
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
      setTargetUser('')
    } catch (err) {
      console.error('Failed to start call:', err)
      stopAllSounds()
      setCallStatus('')
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const acceptCall = async () => {
    stopAllSounds()
    clearTimeout(callTimeoutRef.current)
    hasTimedOutRef.current = false

    // Play sound on user interaction (this will work)
    playSound(callReceivedRef)
    setTimeout(() => stopSound(callReceivedRef), 100) // Stop it immediately, was just for testing browser permission

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })

      if (userAudio.current) {
        userAudio.current.srcObject = stream
      }

      const peer = new Peer({
        initiator: false,
        trickle: false,
        stream: stream,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
          ]
        }
      })

      peer.on('signal', signal => {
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

    if (notifyOther && remoteSidRef.current) {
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
      <h4>
        <Phone
          size={16}
          style={{ marginRight: '0.5rem', verticalAlign: 'middle' }}
        />
        Voice Calls
      </h4>

      <audio ref={userAudio} muted />

      {!inCall && !incomingCall && (
        <div className='call-controls'>
          <input
            type='text'
            placeholder='Username to call'
            value={targetUser}
            onChange={e => setTargetUser(e.target.value)}
          />
          <button
            onClick={() => startCall(targetUser)}
            disabled={!targetUser.trim()}
            className='call-button'
          >
            <PhoneOutgoing
              size={16}
              style={{ verticalAlign: 'middle', paddingRight: '0.5rem' }}
            />
            Call
          </button>
        </div>
      )}

      {incomingCall && !inCall && (
        <div className='incoming-call'>
          <PhoneIncoming size={20} className='ringing-icon' />

          <p>{incomingCall.from_username} is calling...</p>
          <div className='call-actions'>
            <button onClick={acceptCall} className='accept-button'>
              <Phone size={16} />
            </button>
            <button onClick={declineCall} className='decline-button'>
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
          <button onClick={endCall} className='end-call-button'>
            <PhoneOff size={16} style={{ verticalAlign: 'middle' }} />
          </button>
        </div>
      )}
    </div>
  )
})

export default VoiceCall
