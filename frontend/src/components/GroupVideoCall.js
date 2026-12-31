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
  Expand,
  Minimize2,
  RotateCcw,
  ScreenShare,
  ScreenShareOff,
  Shrink,
  PhoneOff,
  Settings,
  Users,
  Video,
  ZoomIn,
  ZoomOut,
  Volume2,
  VolumeX
} from 'lucide-react'
import {
  AUTO_SCREEN_START,
  AUTO_SCREEN_STEPS,
  SCREEN_QUALITY_PRESETS,
  VIDEO_QUALITY_PRESETS,
  detectOptimalQuality,
  limitVideoBitrate,
  nextAutoScreen,
  readVideoLimits
} from '../utils/videoQuality'

import { chosenConstraints, replaceDevice, useOutput } from '../utils/callDevices'
import { holdCall, onCallAction, releaseCall } from '../utils/calls'
import { CallMenu, DeviceMenu } from './CallMenu'
import CallTimer from './CallTimer'
import ConfirmModal from './ConfirmModal'
import { useAloneTimeout } from '../utils/useAloneTimeout'
import { useName } from '../utils/people'
import { MAX_ZOOM, useZoomPan } from '../utils/useZoomPan'
import './GroupVideoCall.css'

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
function GroupVideoCall ({ socket, username, userId, roomName, rooms, buttonSlot, onStart, busy, output, ref }) {
  const [inCall, setInCall] = useState(false)
  const [peers, setPeers] = useState({})
  const [audioEnabled, setAudioEnabled] = useState(true)
  const [videoEnabled, setVideoEnabled] = useState(true)
  const [isVideoCall, setIsVideoCall] = useState(false)
  // Open menu in the call: 'audio', 'video' (devices) or 'quality'
  const [menu, setMenu] = useState(null)
  // People silenced on this device only
  const [mutedIds, setMutedIds] = useState([])
  const [switching, setSwitching] = useState(false)
  const name = useName()
  const [videoQuality, setVideoQuality] = useState('auto')
  const [pipMode, setPipMode] = useState(false)
  // A window of its own that stays on top, where the browser offers one
  const [ownWindow, setOwnWindow] = useState(null)
  // The camera waits here while the screen is sent in its place
  const cameraRef = useRef(null)
  const [sharing, setSharing] = useState(false)
  const [screenQuality, setScreenQuality] = useState('auto')
  const [localWhole, toggleLocalWhole] = useWhole(sharing)
  const screenQualityRef = useRef('auto')
  const autoScreenRef = useRef(AUTO_SCREEN_START)
  const [callRoomName, setCallRoomName] = useState(null)

  const localStreamRef = useRef(null)
  const audioContextRef = useRef(null)
  const activeRoomRef = useRef(null)
  const requestId = useRef(0)
  const iceServersRef = useRef([])
  const qualityRef = useRef('auto')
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
      openOwnWindow()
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
    // Moving to or from its own window makes a new video element
  }, [inCall, isVideoCall, ownWindow])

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
        const { peer } = peersRef.current[fromUserId]
        if (!peer.destroyed) peer.signal(signal) // Closed by itself just before they leave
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

    // Who shares their screen travels over the call's own data channel
    peer.on('data', data => {
      try {
        const { sharing } = JSON.parse(data)
        if (!peersRef.current[targetUserId]) return
        peersRef.current[targetUserId].sharing = Boolean(sharing)
        setPeers({ ...peersRef.current })
      } catch (err) {
        console.error('Unreadable call message:', err)
      }
    })

    peer.on('connect', () => {
      console.log('🎉 Peer connected:', targetUserId)
      if (cameraRef.current) peer.send(JSON.stringify({ sharing: true }))
      limitBitrate(peer._pc)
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

  const startCall = async (withVideo = false, room = roomName) => {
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

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: await chosenConstraints('audio'),
        video: withVideo && (await chosenConstraints('video', videoQuality))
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
      activeRoomRef.current = room
      iceServersRef.current = iceServers
      qualityRef.current = videoQuality
      localStreamRef.current = stream
      holdCall('room')
      // The new microphone and camera start switched on
      setAudioEnabled(true)
      setVideoEnabled(true)
      setInCall(true)
      setCallRoomName(room)

      console.log('📡 Emitting join_call')
      socket.timeout(10000).emit('join_call', { roomName: room, isVideo: withVideo }, (err, joined) => {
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
    releaseCall('room')
    releaseAudio()
    console.log('📴 Ending call')

    // Stop all tracks
    cameraRef.current?.stop()
    cameraRef.current = null
    setSharing(false)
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
    setMutedIds([])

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
  useEffect(() => onCallAction('hangup', () => activeRoomRef.current && endCall()), [socket])

  const alone = useAloneTimeout(inCall && Object.keys(peers).length === 0, () => endCall())

  // Needs a click, so it stays in the tab when the browser refuses
  const openOwnWindow = async () => {
    const pip = window.documentPictureInPicture
    if (!pip || pip.window || window.matchMedia('(max-width: 768px)').matches) return
    try {
      const win = await pip.requestWindow({ width: 400, height: 300 })
      // The layout of the tab, not the phone layout the narrow window would get
      const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).flatMap(rule =>
        !(rule instanceof CSSMediaRule) ? [rule] : matchMedia(rule.media.mediaText).matches ? [...rule.cssRules] : [])
      const style = win.document.createElement('style')
      style.textContent = rules.map(rule => rule.cssText).join('\n')
      win.document.head.append(style)
      win.addEventListener('pagehide', () => setOwnWindow(null))
      setOwnWindow(win)
    } catch (err) {
      console.debug('Call stays in the tab:', err)
    }
  }

  // Closed with the call, or when it is expanded again
  useEffect(() => {
    if (ownWindow && !(inCall && pipMode)) ownWindow.close()
  }, [ownWindow, inCall, pipMode])
  useEffect(() => () => window.documentPictureInPicture?.window?.close(), [])

  const togglePipMode = () => {
    if (!pipMode) openOwnWindow()
    setPipMode(!pipMode)
    setMenu(null)
    // Drop the dragged position and size, or they override the next layout
    pipWindowRef.current?.removeAttribute('style')
  }

  // Drag functionality for PiP mode
  const handleMouseDown = e => {
    if (!pipMode || ownWindow) return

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
    setSwitching(true)
    try {
      const track = await replaceDevice(oldTrack, deviceId, quality, qualityRef.current)
      if (attempt !== requestId.current || !localStreamRef.current) {
        track.stop()
        return
      }
      await sendTrack(oldTrack, track, quality)
    } catch (err) {
      console.error('Failed to switch device:', err)
    } finally {
      setSwitching(false)
    }
  }

  // Sends a track in place of another, to everyone in the call
  const sendTrack = async (oldTrack, track, quality = qualityRef.current) => {
    localStreamRef.current = new MediaStream([
      ...localStreamRef.current.getTracks().filter(other => other !== oldTrack),
      track
    ])
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current
    }
    for (const { peer } of Object.values(peersRef.current)) {
      const sender = peer._pc?.getSenders().find(s => s.track === oldTrack)
      await sender?.replaceTrack(track)
      if (track.kind === 'video') await limitBitrate(peer._pc, quality)
    }
  }

  const screenPreset = () => SCREEN_QUALITY_PRESETS[
    screenQualityRef.current === 'auto'
      ? AUTO_SCREEN_STEPS[autoScreenRef.current.step]
      : screenQualityRef.current
  ]

  // A shared screen has its own limit
  const limitBitrate = (pc, quality = qualityRef.current) =>
    limitVideoBitrate(
      pc,
      quality,
      cameraRef.current ? screenPreset().maxBitrate : undefined
    ).catch(err => console.error('Failed to limit video bitrate:', err))

  const fitScreen = async screen => {
    const preset = screenPreset()
    screen.contentHint = screenQualityRef.current === 'auto' ? 'detail' : preset.hint
    await screen.applyConstraints(preset.constraints).catch(err =>
      console.error('Failed to change screen quality:', err)
    )
  }

  const changeScreenQuality = async quality => {
    setScreenQuality(quality)
    screenQualityRef.current = quality
    autoScreenRef.current = AUTO_SCREEN_START
    await applyScreenQuality()
  }

  const applyScreenQuality = async () => {
    if (!cameraRef.current) return
    await fitScreen(localTrack('video'))
    for (const { peer } of Object.values(peersRef.current)) await limitBitrate(peer._pc)
  }

  // Auto follows the weakest connection in the call and this computer
  useEffect(() => {
    if (!sharing || screenQuality !== 'auto') return
    const timer = setInterval(async () => {
      const limits = await Promise.all(
        Object.values(peersRef.current)
          .filter(({ peer }) => peer.connected)
          .map(({ peer }) => readVideoLimits(peer._pc))
      ).catch(() => [])
      if (!limits.length || screenQualityRef.current !== 'auto') return
      const known = limits.map(limit => limit.bandwidth).filter(Boolean)
      const { step } = autoScreenRef.current
      autoScreenRef.current = nextAutoScreen(
        autoScreenRef.current,
        known.length ? Math.min(...known) : undefined,
        limits.some(limit => limit.cpuLimited)
      )
      if (autoScreenRef.current.step !== step) await applyScreenQuality()
    }, 5000)
    return () => clearInterval(timer)
  }, [sharing, screenQuality])

  const tellSharing = value => {
    for (const { peer } of Object.values(peersRef.current)) {
      if (peer.connected) peer.send(JSON.stringify({ sharing: value }))
    }
  }

  const startSharing = async () => {
    const camera = localTrack('video')
    if (!camera || cameraRef.current) return
    autoScreenRef.current = AUTO_SCREEN_START
    let screen
    try {
      // Asked through the window that was clicked, which may be the call's own window
      const stream = await (ownWindow || window).navigator.mediaDevices.getDisplayMedia({
        video: screenPreset().constraints,
        audio: false
      })
      screen = stream.getVideoTracks()[0]
    } catch (err) {
      return console.debug('Screen sharing cancelled:', err)
    }
    if (!localStreamRef.current || localTrack('video') !== camera) return screen.stop()
    await fitScreen(screen)
    // The browser's own Stop sharing button
    screen.addEventListener('ended', stopSharing)
    cameraRef.current = camera
    setSharing(true)
    await sendTrack(camera, screen)
    tellSharing(true)
  }

  const stopSharing = async () => {
    const camera = cameraRef.current
    const screen = localTrack('video')
    if (!camera || !screen) return
    cameraRef.current = null
    screen.stop()
    setSharing(false)
    await sendTrack(screen, camera)
    tellSharing(false)
  }

  const changeVideoQuality = async newQuality => {
    await switchTrack('video', localTrack('video')?.getSettings().deviceId, newQuality)
    setVideoQuality(newQuality)
    qualityRef.current = newQuality
  }

  const toggleMenu = kind => setMenu(menu === kind ? null : kind)

  const toggleMuted = peerId =>
    setMutedIds(ids =>
      ids.includes(peerId) ? ids.filter(id => id !== peerId) : [...ids, peerId]
    )

  // The back camera of a phone must not be mirrored
  const mirrored = !sharing && localTrack('video')?.getSettings().facingMode !== 'environment'
  const presenting = sharing || Object.values(peers).some(peer => peer.sharing)
  const canShare = isVideoCall && Boolean(navigator.mediaDevices?.getDisplayMedia)
  const callRoom = rooms.find(room => room.name === callRoomName)
  const openCall = rooms.find(room => room.name === roomName)?.call

  if (!inCall) {
    return buttonSlot && createPortal(
      <div className='call-start-section'>
        {/* Call Buttons */}
        <div className='call-start-buttons'>
          <button
            onClick={() => startCall(false)}
            disabled={Boolean(busy)}
            className='audio-call-btn'
            title={
              busy
                ? busy
                : openCall
                ? `Join call (${openCall.user_ids.length} in call)`
                : 'Start audio call'
            }
          >
            <Headset size={18} />
          </button>
          <button
            onClick={() => startCall(true)}
            disabled={Boolean(busy)}
            className='video-call-btn'
            title={
              busy
                ? busy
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

  const callWindow = (
    <div
      ref={pipWindowRef}
      className={`call-interface ${pipMode ? 'pip-mode' : ''} ${ownWindow ? 'own-window' : ''}`}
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

      <div className={`video-grid ${presenting ? 'presenting' : ''}`}>
        {/* Local video */}
        <div className={`video-container local ${mirrored ? 'mirrored' : ''} ${speaking ? 'speaking' : ''} ${sharing ? 'presenter' : ''} ${localWhole ? 'whole' : ''}`}>
          {isVideoCall ? (
            <>
              <video ref={localVideoRef} autoPlay muted playsInline />
              <FitButton whole={localWhole} onToggle={toggleLocalWhole} />
            </>
          ) : (
            <div className='audio-only-avatar'>
              <div className='avatar-circle'>
                {name(username)[0].toUpperCase()}
              </div>
            </div>
          )}
          <div className='video-label'>
            {name(username)} (You)
            {!videoEnabled && isVideoCall && <CameraOff size={14} />}
            {!audioEnabled && <MicOff size={14} />}
          </div>
        </div>

        {/* Remote videos */}
        {Object.entries(peers).map(([peerId, peerData]) => (
          <RemoteVideo
            key={peerId}
            stream={peerData.stream}
            presenter={peerData.sharing}
            username={name(peerData.username)}
            audioContext={audioContextRef.current}
            muted={mutedIds.includes(peerId)}
            onToggleMuted={() => toggleMuted(peerId)}
          />
        ))}
      </div>

      <div className='call-controls'>
        {menu === 'quality' && (
          <CallMenu
            sections={[
              // The camera is not sent while sharing
              !sharing && {
                title: 'Video quality',
                options: Object.entries(VIDEO_QUALITY_PRESETS).map(([key, preset]) => ({
                  key,
                  label: preset.label.split(' - ')[0],
                  active: videoQuality === key,
                  choose: () => changeVideoQuality(key)
                }))
              },
              canShare && {
                title: 'Screen share quality',
                options: [
                  ['auto', { label: 'Auto (adapts to connection)' }],
                  ...Object.entries(SCREEN_QUALITY_PRESETS)
                ].map(([key, preset]) => ({
                  key,
                  label: preset.label,
                  active: screenQuality === key,
                  choose: () => changeScreenQuality(key)
                }))
              }
            ].filter(Boolean)}
            onClose={() => setMenu(null)}
          />
        )}
        {(menu === 'audio' || menu === 'video') && (
          <DeviceMenu
            key={menu}
            track={localTrack(menu)}
            onChoose={deviceId => switchTrack(menu, deviceId)}
            output={output}
            onClose={() => setMenu(null)}
          />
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
            title='Choose microphone and sound output'
          >
            <ChevronUp size={16} />
          </button>
        </div>

        {isVideoCall && (
          <div className='device-control'>
            <button
              onClick={toggleVideo}
              disabled={sharing}
              className={`control-btn ${!videoEnabled ? 'disabled' : ''}`}
              title={videoEnabled ? 'Stop video' : 'Start video'}
            >
              {videoEnabled ? <Camera size={20} /> : <CameraOff size={20} />}
            </button>
            <button
              className='device-menu-btn'
              onClick={() => toggleMenu('video')}
              disabled={switching || sharing}
              aria-expanded={menu === 'video'}
              title='Choose camera'
            >
              <ChevronUp size={16} />
            </button>
          </div>
        )}

        {/* Phones cannot share their screen */}
        {canShare && (
          <button
            onClick={sharing ? stopSharing : startSharing}
            className={`control-btn ${sharing ? 'sharing' : ''}`}
            title={sharing ? 'Stop sharing' : 'Share screen'}
          >
            {sharing ? <ScreenShareOff size={20} /> : <ScreenShare size={20} />}
          </button>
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

  return (
    <>
      {/* Sound stays in the tab: a new window may not start playing sound by itself */}
      {Object.entries(peers).map(([peerId, peerData]) => (
        <PeerSound
          key={peerId}
          stream={peerData.stream}
          muted={mutedIds.includes(peerId)}
          outputId={output.id}
        />
      ))}
      {ownWindow ? createPortal(callWindow, ownWindow.document.body) : callWindow}
      {alone.secondsLeft !== null && createPortal(
        <ConfirmModal
          title='You are the only one in this call'
          message={`The call ends in ${alone.secondsLeft} seconds unless you stay.`}
          confirmText='Stay'
          cancelText='End call'
          onConfirm={alone.stay}
          onCancel={() => endCall()}
          onClose={alone.stay}
        />,
        (ownWindow || window).document.body
      )}
    </>
  )
}

function PeerSound ({ stream, muted, outputId }) {
  const audioRef = useRef(null)
  useOutput(audioRef, outputId, stream)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !stream) return
    const play = () => {
      audio.srcObject = null
      audio.srcObject = stream
      audio.play().catch(err => console.error('Failed to play call:', err))
    }
    play()
    // Safari can stay silent unless it is attached again once sound arrives
    const [audioTrack] = stream.getAudioTracks()
    audioTrack?.addEventListener('unmute', play)
    return () => audioTrack?.removeEventListener('unmute', play)
  }, [stream])

  return <audio ref={audioRef} className='call-sound' muted={muted} />
}

// Component for remote video streams
// Shows the whole picture, or crops it to fill its tile. Shared screens start whole.
function useWhole (presenter) {
  const [whole, setWhole] = useState(Boolean(presenter))
  useEffect(() => setWhole(Boolean(presenter)), [presenter])
  return [whole, () => setWhole(value => !value)]
}

function FitButton ({ whole, onToggle }) {
  return (
    <button className='fit-btn' onClick={onToggle} title={whole ? 'Crop to fill' : 'Show whole picture'}>
      {whole ? <Expand size={18} /> : <Shrink size={18} />}
    </button>
  )
}

function RemoteVideo ({ stream, presenter, username, audioContext, muted, onToggleMuted }) {
  const videoRef = useRef(null)
  const [whole, toggleWhole] = useWhole(presenter)
  const zoom = useZoomPan(Boolean(presenter && stream))
  const speaking = useSpeaking(stream, audioContext)

  useEffect(() => {
    const video = videoRef.current
    if (!video || !stream) return
    video.srcObject = stream
    video.play().catch(err => console.error('Failed to play call video:', err))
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
    <div
      ref={zoom.boxRef}
      {...zoom.handlers}
      className={`video-container remote ${hasVideo ? '' : 'audio-only'} ${speaking ? 'speaking' : ''} ${presenter ? 'presenter' : ''} ${zoom.scale > 1 ? 'zoomed' : ''} ${whole ? 'whole' : ''}`}
    >
      <video ref={videoRef} autoPlay playsInline muted style={zoom.style} />
      {presenter && (
        <div className='zoom-controls'>
          <button onClick={zoom.zoomOut} disabled={zoom.scale <= 1} title='Zoom out'>
            <ZoomOut size={16} />
          </button>
          <span>{Math.round(zoom.scale * 100)}%</span>
          <button onClick={zoom.zoomIn} disabled={zoom.scale >= MAX_ZOOM} title='Zoom in'>
            <ZoomIn size={16} />
          </button>
          <button onClick={zoom.reset} disabled={zoom.scale <= 1} title='Reset zoom'>
            <RotateCcw size={16} />
          </button>
        </div>
      )}
      {!hasVideo && (
        <div className='audio-only-avatar'>
          <div className='avatar-circle'>{username[0].toUpperCase()}</div>
        </div>
      )}
      <div className='video-label'>{username}</div>
      {hasVideo && <FitButton whole={whole} onToggle={toggleWhole} />}
      <button
        className={`mute-person-btn ${muted ? 'disabled' : ''}`}
        onClick={onToggleMuted}
        title={muted ? `Unmute ${username} for me` : `Mute ${username} for me`}
      >
        {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
      </button>
    </div>
  )
}

export default GroupVideoCall
