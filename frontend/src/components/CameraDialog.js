import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { Dialog } from './Feedback'
import './CameraDialog.css'

// Takes a photo with a camera of this computer
function CameraDialog ({ onPhoto, onClose }) {
  const videoRef = useRef(null)
  const [cameras, setCameras] = useState([])
  const [camera, setCamera] = useState('') // The browser picks the first one
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let stream
    let closed = false
    const stop = () => stream?.getTracks().forEach(track => track.stop())
    setReady(false)
    setError('')
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1920 }, height: { ideal: 1080 }, ...(camera && { deviceId: { exact: camera } }) }
        })
        if (closed) return stop()
        videoRef.current.srcObject = stream
        setReady(false) // The camera before may have become ready meanwhile
        // Their names are only known once the camera is allowed
        const devices = await navigator.mediaDevices.enumerateDevices()
        if (!closed) setCameras(devices.filter(device => device.kind === 'videoinput'))
      } catch (err) {
        console.error('Camera not available:', err)
        if (!closed) {
          setError(err.name === 'NotAllowedError'
            ? 'Allow the camera for this site in your browser, then try again.'
            : 'This camera does not work. Another app may be using it.')
        }
      }
    }
    start()
    return () => { closed = true; stop() }
  }, [camera])

  const take = () => {
    const video = videoRef.current
    const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight })
    canvas.getContext('2d').drawImage(video, 0, 0)
    canvas.toBlob(blob => {
      onPhoto(new File([blob], 'photo.jpg', { type: 'image/jpeg' }))
      onClose()
    }, 'image/jpeg', 0.92)
  }

  return (
    <Dialog title='Take a photo' onClose={onClose}>
      <div className='camera-dialog'>
        {error ? <p role='alert'>{error}</p> : (
          <video ref={videoRef} autoPlay muted playsInline onLoadedData={() => setReady(true)} />
        )}
        {cameras.length > 1 && (
          <select aria-label='Camera' value={camera || videoRef.current?.srcObject?.getVideoTracks()[0]?.getSettings().deviceId}
            onChange={event => setCamera(event.target.value)}>
            {cameras.map(({ deviceId, label }, index) => (
              <option key={deviceId} value={deviceId}>{label || `Camera ${index + 1}`}</option>
            ))}
          </select>
        )}
        <button type='button' className='settings-button primary' disabled={!ready || Boolean(error)} onClick={take}>
          <Camera size={18} /> Take photo
        </button>
      </div>
    </Dialog>
  )
}

export default CameraDialog
