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

  const peerRef = useRef(null)
  const userAudio = useRef(null)
  const callTimeoutRef = useRef(null)
  const CALL_TIMEOUT_MS = 15000

  useEffect(() => {
    if (!socket) return

    socket.on('incoming_call', data => {
      console.log('Incoming call from:', data.from_username)
      setIncomingCall(data)

      callTimeoutRef.current = setTimeout(() => {
        if (incomingCall) {
          declineCall()
          socket.emit('call_missed', {
            from_username: data.from_username,
            to_username: username
          })
        }
      }, CALL_TIMEOUT_MS)
    })

    socket.on('call_accepted', data => {
      console.log('Call accepted')
      clearTimeout(callTimeoutRef.current)
      setCallStatus('connecting')
      if (peerRef.current) {
        peerRef.current.signal(data.signal)
      }
    })

    socket.on('call_declined', data => {
      console.log('Call declined')
      clearTimeout(callTimeoutRef.current)
      setCallStatus('')
      setInCall(false)
      alert(`${data.username} declined your call`)
      cleanup()
    })

    socket.on('call_missed', data => {
      console.log('Call was missed')
      clearTimeout(callTimeoutRef.current)
      setCallStatus('')
      setInCall(false)
      alert(`${data.username} didn't answer`)
      cleanup()
    })

    socket.on('call_ended', () => {
      console.log('Call ended by other party')
      endCall()
    })

    socket.on('ice_candidate', data => {
      if (peerRef.current && data.candidate) {
        peerRef.current.signal(data.candidate)
      }
    })

    return () => {
      socket.off('incoming_call')
      socket.off('call_accepted')
      socket.off('call_declined')
      socket.off('call_missed')
      socket.off('call_ended')
      if (callTimeoutRef.current) {
        clearTimeout(callTimeoutRef.current)
      }
    }
  }, [socket, incomingCall, username])

  const cleanup = () => {
    if (peerRef.current) {
      peerRef.current.destroy()
      peerRef.current = null
    }
    if (userAudio.current && userAudio.current.srcObject) {
      userAudio.current.srcObject.getTracks().forEach(track => track.stop())
    }
  }

  const startCall = async targetUsername => {
    if (!targetUsername || !targetUsername.trim()) {
      console.error('No target username provided')
      return
    }

    try {
      setCallStatus('ringing')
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
        console.log('Received remote stream')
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

      callTimeoutRef.current = setTimeout(() => {
        if (callStatus !== 'connected') {
          socket.emit('call_missed', {
            from_username: username,
            to_username: targetUsername
          })
          alert('Call timeout - no answer')
          endCall()
        }
      }, CALL_TIMEOUT_MS)
    } catch (err) {
      console.error('Failed to start call:', err)
      setCallStatus('')
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const acceptCall = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })

      // streamRef.current = stream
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
        console.log('Received remote stream')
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
      setInCall(true)
      setIncomingCall(null)
    } catch (err) {
      console.error('Failed to accept call:', err)
      alert('Could not access microphone. Please check permissions.')
    }
  }

  const declineCall = () => {
    clearTimeout(callTimeoutRef.current)

    if (incomingCall) {
      socket.emit('call_declined', {
        target_sid: incomingCall.from_sid,
        username: username
      })
    }

    setIncomingCall(null)
  }

  const endCall = () => {
    clearTimeout(callTimeoutRef.current)

    if (inCall) {
      socket.emit('call_ended')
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
