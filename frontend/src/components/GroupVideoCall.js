import { getIceServers } from '../services/api'
import React, { useState, useRef, useEffect, useImperativeHandle } from 'react'
import { createPortal } from 'react-dom'
import Peer from 'simple-peer'
import {
  Camera,
  CameraOff,
  ChevronUp,
  Headset,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  Settings,
  Users,
  Video
} from 'lucide-react'
import {
  VIDEO_QUALITY_PRESETS,
  detectOptimalQuality,
  getVideoConstraints,
  limitVideoBitrate
} from '../utils/videoQuality'

import CallTimer from './CallTimer'
import './GroupVideoCall.css'

const getConstraints = (kind, quality, deviceId) => ({
  ...(kind === 'audio'
    ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    : getVideoConstraints(quality, 'user')),
  ...(deviceId && { deviceId: { exact: deviceId }, facingMode: undefined })
})

// True while someone talks on the stream, and for a moment after
function useSpeaking (stream, audioContext) {
  const [speaking, setSpeaking] = useState(false)

  useEffect(() => {
    if (!audioContext || !stream?.getAudioTracks().length) return
    const source = audioContext.createMediaStreamSource(stream)
    const analyser = audioContext.createAnalyser()
    source.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    let lastHeard = -Infinity
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const volume = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
      if (volume > 0.02) lastHeard = performance.now()
      setSpeaking(performance.now() - lastHeard < 600)
    }, 150)
    return () => {
      clearInterval(timer)
      source.disconnect()
      setSpeaking(false)
    }
  }, [stream, audioContext])

  return speaking
}

// Stays mounted on every screen so a call survives navigation. Only the start buttons move into the open room's header.
function GroupVideoCall ({ socket, username, userId, roomName, rooms, buttonSlot, onStart, busy, ref }) {
  const [inCall, setInCall] = useState(false)
  const [peers, setPeers] = useState({})
  const [audioEnabled, setAudioEnabled] = useState(true)
  const [videoEnabled, setVideoEnabled] = useState(true)
  const [isVideoCall, setIsVideoCall] = useState(false)
  // Open menu in the call: 'audio', 'video' (devices) or 'quality'
  const [menu, setMenu] = useState(null)
  const [devices, setDevices] = useState([])
  const [switching, setSwitching] = useState(false)
  const [videoQuality, setVideoQuality] = useState('auto')
  const [pipMode, setPipMode] = useState(false)
  const [callRoomName, setCallRoomName] = useState(null)

  const localStreamRef = useRef(null)
  const audioContextRef = useRef(null)
  const activeRoomRef = useRef(null)
  const requestId = useRef(0)
  const iceServersRef = useRef([])
  const qualityRef = useRef('auto')
  const deviceIdsRef = useRef({})
  const localVideoRef = useRef(null)
  const peersRef = useRef({})
  const pipWindowRef = useRef(null)
  const dragStateRef = useRef({ isDragging: false, offsetX: 0, offsetY: 0 })
  const speaking = useSpeaking(inCall ? localStreamRef.current : null, audioContextRef.current)

  useEffect(() => {
    const optimal = detectOptimalQuality()
    console.log('🎯 Detected optimal quality:', optimal)
  }, [])

  // Auto-switch to PiP mode when room changes while in a call
  useEffect(() => {
    if (inCall && callRoomName && roomName !== callRoomName) {
      console.log('⚠️ Room changed while in call, switching to PiP mode')
      setPipMode(true)
    }
  }, [roomName, callRoomName, inCall])

  useEffect(() => {
    if (localStreamRef.current && localVideoRef.current) {
      console.log('✅ Setting video source in useEffect')
      localVideoRef.current.srcObject = localStreamRef.current
      localVideoRef.current.play().catch(err => {
        console.error('Failed to play local video:', err)
      })
    }
  }, [inCall, isVideoCall])

  useEffect(() => {
    if (!socket) return

    // Someone wants to connect with us
    socket.on('user_joined_call', async data => {
      console.log('📞 User joined call:', data.username, 'UserID:', data.userId)

      if (!localStreamRef.current) {
        console.warn('No local stream available yet')
        return
      }

      const peer = createPeer(data.userId, null, localStreamRef.current)

      peersRef.current[data.userId] = {
        peer,
        stream: null,
        username: data.username
      }
    })

    // Receiving signal from existing participant
    socket.on('call_signal', data => {
      console.log('📡 Received signal from userId:', data.userId)

      const { userId: fromUserId, signal } = data

      // If we already have a peer for this user, add their signal
      if (peersRef.current[fromUserId]) {
        console.log('Adding signal to existing peer')
        peersRef.current[fromUserId].peer.signal(signal)
      } else {
        // Create a new peer for incoming connection
        console.log('Creating new peer for signal from', fromUserId)

        if (!localStreamRef.current) {
          console.warn('No local stream for new peer')
          return
        }

        const peer = createPeer(fromUserId, signal, localStreamRef.current)

        peersRef.current[fromUserId] = {
          peer,
          stream: null,
          username: data.username || 'Unknown'
        }
        setPeers({ ...peersRef.current })
      }
    })

    // User left the call
    socket.on('user_left_call', data => {
      console.log('👋 User left call:', data.username)

      if (peersRef.current[data.userId]) {
        peersRef.current[data.userId].peer.destroy()
        delete peersRef.current[data.userId]
        setPeers({ ...peersRef.current })
      }
    })

    return () => {
      socket.off('user_joined_call')
      socket.off('call_signal')
      socket.off('user_left_call')
    }
  }, [socket, username, userId])

  const createPeer = (targetUserId, incomingSignal, stream) => {
    const peer = new Peer({
      initiator: !incomingSignal,
      trickle: true, // ← CHANGED: Enable ICE trickling
      stream: stream,
      config: {
        iceServers: iceServersRef.current
      }
    })

    if (incomingSignal) {
      peer.signal(incomingSignal)
    }

    // This will fire MULTIPLE times with trickle: true
    peer.on('signal', signal => {
      console.log('📡 Sending signal to', targetUserId)
      socket.emit('send_call_signal', {
        targetUserId,
        signal,
        userId
      })
    })

    peer.on('stream', remoteStream => {
      console.log('📺 Received stream from user:', targetUserId)

      if (peersRef.current[targetUserId]) {
        peersRef.current[targetUserId].stream = remoteStream
        setPeers({ ...peersRef.current })
      }
    })

    peer.on('connect', () => {
      console.log('🎉 Peer connected:', targetUserId)
      limitVideoBitrate(peer._pc, qualityRef.current).catch(err =>
        console.error('Failed to limit video bitrate:', err)
      )
    })

    peer.on('error', err => {
      console.error('❌ Peer error:', err)
    })

    return peer
  }

  useEffect(() => {
    if (!socket) return
    const revoked = () => endCall(false)
    socket.on('call_revoked', revoked)
    socket.on('disconnect', revoked)
    return () => {
      socket.off('call_revoked', revoked)
      socket.off('disconnect', revoked)
      endCall()
    }
  }, [socket])

  const startCall = async (withVideo = false) => {
    const attempt = ++requestId.current
    onStart()
    // Created during the tap, or phones keep it suspended
    audioContextRef.current ??= new AudioContext()
    // Keeps iPhones in call mode while the microphone restarts
    if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'
    try {
      console.log(
        '🎙️ Starting call, video:',
        withVideo,
        'quality:',
        videoQuality
      )
      setIsVideoCall(withVideo)

      const actualQuality =
        videoQuality === 'auto' ? detectOptimalQuality() : videoQuality
      console.log('📊 Using quality:', actualQuality)

      // Use the devices picked in an earlier call, unless they are unplugged
      const plugged = (await navigator.mediaDevices.enumerateDevices()).map(d => d.deviceId)
      const pick = kind => {
        const id = deviceIdsRef.current[kind]
        return getConstraints(kind, videoQuality, plugged.includes(id) ? id : undefined)
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: pick('audio'),
        video: withVideo && pick('video')
      })

      console.log('✅ Got media stream:', stream.getTracks())
      const iceServers = await getIceServers()

      if (withVideo) {
        const videoTrack = stream.getVideoTracks()[0]
        const settings = videoTrack.getSettings()
        console.log(
          `📹 Video resolution: ${settings.width}x${settings.height} @ ${settings.frameRate}fps`
        )
      }

      if (attempt !== requestId.current || !socket.connected) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      activeRoomRef.current = roomName
      iceServersRef.current = iceServers
      qualityRef.current = videoQuality
      localStreamRef.current = stream
      // The new microphone and camera start switched on
      setAudioEnabled(true)
      setVideoEnabled(true)
      setInCall(true)
      setCallRoomName(roomName)

      console.log('📡 Emitting join_call')
      socket.timeout(10000).emit('join_call', { roomName, isVideo: withVideo }, (err, joined) => {
        if (attempt === requestId.current && (err || !joined)) endCall(Boolean(err))
      })
    } catch (err) {
      console.error('❌ Failed to get media:', err)
      if (attempt === requestId.current) releaseAudio()
      alert(
        `Could not access ${
          withVideo ? 'camera/microphone' : 'microphone'
        }. Error: ${err.message}`
      )
    }
  }

  const releaseAudio = () => {
    audioContextRef.current?.close()
    audioContextRef.current = null
    if (navigator.audioSession) navigator.audioSession.type = 'auto'
  }

  const endCall = (notify = true) => {
    requestId.current++
    releaseAudio()
    console.log('📴 Ending call')

    // Stop all tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => {
        track.stop()
        console.log('Stopped track:', track.kind)
      })
      localStreamRef.current = null
    }

    // Clear video source
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null
    }

    // Destroy all peer connections
    Object.entries(peersRef.current).forEach(([peerId, { peer }]) => {
      console.log('Destroying peer:', peerId)
      peer.destroy()
    })

    peersRef.current = {}
    setPeers({})
    setInCall(false)
    setPipMode(false)
    setMenu(null)

    // Notify server using the room where the call was started
    if (notify && socket.connected && activeRoomRef.current) {
      socket.emit('leave_call', { roomName: activeRoomRef.current })
    }
    activeRoomRef.current = null
    setCallRoomName(null)
  }

  const toggleAudio = () => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0]
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled
        setAudioEnabled(audioTrack.enabled)
        console.log('Audio:', audioTrack.enabled ? 'enabled' : 'disabled')
      }
    }
  }

  const toggleVideo = () => {
    if (localStreamRef.current && isVideoCall) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0]
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled
        setVideoEnabled(videoTrack.enabled)
        console.log('Video:', videoTrack.enabled ? 'enabled' : 'disabled')
      }
    }
  }

  useImperativeHandle(ref, () => ({ startCall }))

  const togglePipMode = () => {
    setPipMode(!pipMode)
    setMenu(null)
    // Drop the dragged position and size, or they override the next layout
    pipWindowRef.current?.removeAttribute('style')
  }

  // Drag functionality for PiP mode
  const handleMouseDown = e => {
    if (!pipMode) return

    // Don't drag if clicking on buttons or interactive elements
    if (
      e.target.closest(
        '.pip-toggle-btn, .control-btn, .end-call-btn, .quality-control-in-call, button, video'
      )
    ) {
      return
    }

    // Don't drag if clicking on the resize handle area (bottom-right 15px)
    const rect = pipWindowRef.current.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const clickY = e.clientY - rect.top
    const isResizeArea = clickX > rect.width - 15 && clickY > rect.height - 15

    if (isResizeArea) {
      return
    }

    dragStateRef.current = {
      isDragging: true,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top
    }

    e.preventDefault()
  }

  useEffect(() => {
    let rafId = null

    const handleMouseMove = e => {
      if (!dragStateRef.current.isDragging || !pipMode) return

      // Cancel any pending animation frame
      if (rafId) {
        cancelAnimationFrame(rafId)
      }

      // Use requestAnimationFrame for smoother updates
      rafId = requestAnimationFrame(() => {
        const x = e.clientX - dragStateRef.current.offsetX
        const y = e.clientY - dragStateRef.current.offsetY

        if (pipWindowRef.current) {
          // Remove right/bottom auto positioning
          pipWindowRef.current.style.right = 'auto'
          pipWindowRef.current.style.bottom = 'auto'
          pipWindowRef.current.style.left = `${x}px`
          pipWindowRef.current.style.top = `${y}px`
        }
      })
    }

    const handleMouseUp = () => {
      dragStateRef.current.isDragging = false
      if (rafId) {
        cancelAnimationFrame(rafId)
      }
    }

    if (pipMode) {
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)

      return () => {
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
        if (rafId) {
          cancelAnimationFrame(rafId)
        }
      }
    }
  }, [pipMode])

  const localTrack = kind =>
    localStreamRef.current?.getTracks().find(track => track.kind === kind)

  // Replace the microphone or camera in the running call
  const switchTrack = async (kind, deviceId, quality = qualityRef.current) => {
    const oldTrack = localTrack(kind)
    if (!oldTrack || switching) return
    const attempt = requestId.current
    const open = (id, q) =>
      navigator.mediaDevices.getUserMedia({ [kind]: getConstraints(kind, q, id) })
    setSwitching(true)
    const oldId = oldTrack.getSettings().deviceId
    // Phones can only open one camera at a time
    oldTrack.stop()
    try {
      const stream = await open(deviceId, quality).catch(err => {
        console.error('Failed to switch device:', err)
        alert(`Could not switch the ${kind === 'audio' ? 'microphone' : 'camera'}.`)
        return open(oldId, qualityRef.current)
      })
      const [track] = stream.getTracks()
      if (attempt !== requestId.current || !localStreamRef.current) {
        track.stop()
        return
      }
      // Stay muted or hidden
      track.enabled = oldTrack.enabled
      deviceIdsRef.current[kind] = track.getSettings().deviceId
      localStreamRef.current = new MediaStream([
        ...localStreamRef.current.getTracks().filter(other => other !== oldTrack),
        track
      ])
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current
      }
      for (const { peer } of Object.values(peersRef.current)) {
        const sender = peer._pc?.getSenders().find(s => s.track?.kind === kind)
        await sender?.replaceTrack(track)
        if (kind === 'video') {
          await limitVideoBitrate(peer._pc, quality).catch(err =>
            console.error('Failed to limit video bitrate:', err)
          )
        }
      }
    } catch (err) {
      console.error('Failed to switch device:', err)
    } finally {
      setSwitching(false)
    }
  }

  const changeVideoQuality = async newQuality => {
    await switchTrack('video', localTrack('video')?.getSettings().deviceId, newQuality)
    setVideoQuality(newQuality)
    qualityRef.current = newQuality
  }

  const toggleMenu = async kind => {
    if (menu === kind) return setMenu(null)
    if (kind !== 'quality') {
      const all = await navigator.mediaDevices.enumerateDevices()
      setDevices(all.filter(device => device.kind === kind + 'input' && device.deviceId))
    }
    setMenu(kind)
  }

  const menuOptions =
    menu === 'quality'
      ? Object.entries(VIDEO_QUALITY_PRESETS).map(([key, preset]) => ({
          key,
          label: preset.label.split(' - ')[0],
          active: videoQuality === key,
          choose: () => changeVideoQuality(key)
        }))
      : devices.map((device, i) => ({
          key: device.deviceId,
          label: device.label || `${menu === 'audio' ? 'Microphone' : 'Camera'} ${i + 1}`,
          active: localTrack(menu)?.getSettings().deviceId === device.deviceId,
          choose: () => switchTrack(menu, device.deviceId)
        }))

  // The back camera of a phone must not be mirrored
  const mirrored = localTrack('video')?.getSettings().facingMode !== 'environment'
  const callRoom = rooms.find(room => room.name === callRoomName)
  const openCall = rooms.find(room => room.name === roomName)?.call

  if (!inCall) {
    return buttonSlot && createPortal(
      <div className='call-start-section'>
        {/* Call Buttons */}
        <div className='call-start-buttons'>
          <button
            onClick={() => startCall(false)}
            disabled={busy}
            className='audio-call-btn'
            title={
              busy
                ? 'You are already in a call'
                : openCall
                ? `Join call (${openCall.user_ids.length} in call)`
                : 'Start audio call'
            }
          >
            <Headset size={18} />
          </button>
          <button
            onClick={() => startCall(true)}
            disabled={busy}
            className='video-call-btn'
            title={
              busy
                ? 'You are already in a call'
                : openCall
                ? `Join with video (${openCall.user_ids.length} in call)`
                : 'Start video call'
            }
          >
            <Video size={18} />
          </button>
        </div>
      </div>,
      buttonSlot
    )
  }

  return (
    <div
      ref={pipWindowRef}
      className={`call-interface ${pipMode ? 'pip-mode' : ''}`}
      onMouseDown={handleMouseDown}
      onClick={e => {
        if (!e.target.closest('.call-controls')) setMenu(null)
        // On phones the minimized call is a bar that opens when tapped
        if (
          pipMode &&
          window.matchMedia('(max-width: 768px)').matches &&
          !e.target.closest('button')
        ) {
          togglePipMode()
        }
      }}
    >
      {/* PiP Toggle Button */}
      <button
        className='pip-toggle-btn'
        onClick={togglePipMode}
        title={pipMode ? 'Expand call' : 'Minimize to corner'}
      >
        {pipMode ? <Maximize2 size={20} /> : <Minimize2 size={20} />}
      </button>

      <div className='video-grid'>
        {/* Local video */}
        <div className={`video-container local ${mirrored ? 'mirrored' : ''} ${speaking ? 'speaking' : ''}`}>
          {isVideoCall ? (
            <video ref={localVideoRef} autoPlay muted playsInline />
          ) : (
            <div className='audio-only-avatar'>
              <div className='avatar-circle'>
                {username[0].toUpperCase()}
              </div>
            </div>
          )}
          <div className='video-label'>
            {username} (You)
            {!videoEnabled && isVideoCall && <CameraOff size={14} />}
            {!audioEnabled && <MicOff size={14} />}
          </div>
        </div>

        {/* Remote videos */}
        {Object.entries(peers).map(([peerId, peerData]) => (
          <RemoteVideo
            key={peerId}
            stream={peerData.stream}
            username={peerData.username}
            audioContext={audioContextRef.current}
          />
        ))}
      </div>

      <div className='call-controls'>
        {menu && (
          <div className='call-menu'>
            {menuOptions.map(option => (
              <button
                key={option.key}
                className={`quality-option ${option.active ? 'active' : ''}`}
                aria-pressed={option.active}
                onClick={() => {
                  setMenu(null)
                  if (!option.active) option.choose()
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

        <div className='device-control'>
          <button
            onClick={toggleAudio}
            className={`control-btn ${!audioEnabled ? 'disabled' : ''}`}
            title={audioEnabled ? 'Mute' : 'Unmute'}
          >
            {audioEnabled ? <Mic size={20} /> : <MicOff size={20} />}
          </button>
          <button
            className='device-menu-btn'
            onClick={() => toggleMenu('audio')}
            disabled={switching}
            aria-expanded={menu === 'audio'}
            title='Choose microphone'
          >
            <ChevronUp size={16} />
          </button>
        </div>

        {isVideoCall && (
          <div className='device-control'>
            <button
              onClick={toggleVideo}
              className={`control-btn ${!videoEnabled ? 'disabled' : ''}`}
              title={videoEnabled ? 'Stop video' : 'Start video'}
            >
              {videoEnabled ? <Camera size={20} /> : <CameraOff size={20} />}
            </button>
            <button
              className='device-menu-btn'
              onClick={() => toggleMenu('video')}
              disabled={switching}
              aria-expanded={menu === 'video'}
              title='Choose camera'
            >
              <ChevronUp size={16} />
            </button>
          </div>
        )}

        {/* Quality settings during call */}
        {isVideoCall && (
          <button
            className='control-btn quality-control-in-call'
            onClick={() => toggleMenu('quality')}
            disabled={switching}
            aria-expanded={menu === 'quality'}
            title='Change quality'
          >
            <Settings size={20} />
          </button>
        )}

        <button onClick={() => endCall()} className='end-call-btn'>
          <PhoneOff size={20} />
        </button>
      </div>

      <div className='call-info'>
        <Users size={16} />
        {Object.keys(peers).length + 1} in call
        {callRoom?.call && <> · <CallTimer since={callRoom.call.since} /></>}
        {roomName !== callRoomName && <span> • in {callRoom?.display_name || callRoomName}</span>}
        <span className='quality-indicator'>
          • {VIDEO_QUALITY_PRESETS[videoQuality].label.split(' - ')[0]}
        </span>
      </div>
    </div>
  )
}

// Component for remote video streams
function RemoteVideo ({ stream, username, audioContext }) {
  const videoRef = useRef(null)
  const speaking = useSpeaking(stream, audioContext)

  useEffect(() => {
    const video = videoRef.current
    if (!video || !stream) return
    const play = () => {
      video.srcObject = null
      video.srcObject = stream
      video.play().catch(err => console.error('Failed to play call:', err))
    }
    play()
    // Safari can stay silent unless it is attached again once sound arrives
    const [audioTrack] = stream.getAudioTracks()
    audioTrack?.addEventListener('unmute', play)
    return () => audioTrack?.removeEventListener('unmute', play)
  }, [stream])

  if (!stream) {
    return (
      <div className='video-container remote loading'>
        <div className='loading-indicator'>Connecting to {username}...</div>
      </div>
    )
  }

  const hasVideo = stream.getVideoTracks().length > 0

  return (
    <div className={`video-container remote ${hasVideo ? '' : 'audio-only'} ${speaking ? 'speaking' : ''}`}>
      {/* Also plays the sound of people without a camera */}
      <video ref={videoRef} autoPlay playsInline />
      {!hasVideo && (
        <div className='audio-only-avatar'>
          <div className='avatar-circle'>{username[0].toUpperCase()}</div>
        </div>
      )}
      <div className='video-label'>{username}</div>
    </div>
  )
}

export default GroupVideoCall
