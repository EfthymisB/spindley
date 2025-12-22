import React, { useRef, useEffect, useState } from 'react'
import Peer from 'simple-peer'
import { Phone, PhoneOff, PhoneIncoming, PhoneOutgoing } from 'lucide-react'
import './VoiceCall.css'

function VoiceCall ({ socket, username, userId }) {
  const [inCall, setInCall] = useState(false)
  const [incomingCall, setIncomingCall] = useState(null)
  const [targetUser, setTargetUser] = useState('')
  const peerRef = useRef(null)
  const streamRef = useRef(null)

  useEffect(() => {
    if (!socket) return

    socket.on('incoming_call', data => {
      console.log('Incoming call from:', data.from_username)
      setIncomingCall(data)
    })

    socket.on('call_accepted', data => {
      console.log('Call accepted')
      if (peerRef.current) {
        peerRef.current.signal(data.signal)
      }
    })

    socket.on('ice_candidate', data => {
      if (peerRef.current && data.candidate) {
        peerRef.current.signal(data.candidate)
      }
    })

    return () => {
      socket.off('incoming_call')
      socket.off('call_accepted')
      socket.off('ice_candidate')
    }
  }, [socket])

  const startCall = async targetUsername => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })

      streamRef.current = stream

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

      streamRef.current = stream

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

  const endCall = () => {
    if (peerRef.current) {
      peerRef.current.destroy()
      peerRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop())
      streamRef.current = null
    }
    setInCall(false)
    setIncomingCall(null)
  }

  return (
    <div className='voice-call'>
      <h4>Voice Calls</h4>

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
            <PhoneOutgoing size={16} /> Call
          </button>
        </div>
      )}

      {incomingCall && !inCall && (
        <div className='incoming-call'>
          <p>{incomingCall.from_username} is calling...</p>
          <div className='call-buttons'>
            <button onClick={acceptCall} className='accept-button'>
              <Phone size={16} />
            </button>
            <button
              onClick={() => setIncomingCall(null)}
              className='decline-button'
            >
              <PhoneOff size={16} />
            </button>
          </div>
        </div>
      )}

      {inCall && (
        <div className='active-call'>
          <Phone size={20} style={{ verticalAlign: 'middle' }} />
          <p>In call...</p>
          <button onClick={endCall} className='end-call-button'>
            <PhoneOff size={16} style={{ verticalAlign: 'middle' }} />
          </button>
        </div>
      )}
    </div>
  )
}

export default VoiceCall
