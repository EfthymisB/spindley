import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { Camera, FolderOpen, Video } from 'lucide-react'
import { Dialog } from './Feedback'
import CameraDialog from './CameraDialog'
import { android } from '../utils/notifications'

// Browsers on phones offer the camera themselves. The Android app only opens it when it is asked for
const hasCamera = async () => {
  if (!window.matchMedia?.('(hover: hover)').matches || !navigator.mediaDevices) return false
  return (await navigator.mediaDevices.enumerateDevices()).some(({ kind }) => kind === 'videoinput')
}

const FileInput = forwardRef(({ accept, video, onFile, onFiles }, ref) => {
  const inputRef = useRef(null)
  const [asking, setAsking] = useState(false)
  const [camera, setCamera] = useState(false) // On computers

  const open = (type, capture) => {
    const input = inputRef.current
    input.accept = type
    if (capture) input.setAttribute('capture', 'environment')
    else input.removeAttribute('capture')
    input.click()
    setAsking(false)
  }

  useImperativeHandle(ref, () => ({
    open: () => android
      ? setAsking(true)
      : hasCamera().catch(() => false).then(camera => camera ? setAsking(true) : open(accept))
  }))

  const add = files => onFiles ? onFiles(files) : onFile(files[0])

  return (
    <>
      <input ref={inputRef} type='file' accept={accept} multiple={Boolean(onFiles)} style={{ display: 'none' }}
        onChange={event => {
          const files = [...event.target.files]
          event.target.value = ''
          if (files.length) add(files)
        }} />
      {asking && (
        <Dialog title={video ? 'Add a file' : 'Choose a photo'} onClose={() => setAsking(false)}>
          <div className='message-sheet'>
            <button type='button' onClick={() => {
              if (android) return open('image/*', true)
              setAsking(false)
              setCamera(true)
            }}>
              <Camera size={20} /> Take a photo
            </button>
            {video && android && <button type='button' onClick={() => open('video/*', true)}><Video size={20} /> Record a video</button>}
            <button type='button' onClick={() => open(accept)}>
              <FolderOpen size={20} /> {video ? 'Photos, videos or files' : 'Photo library'}
            </button>
          </div>
        </Dialog>
      )}
      {camera && <CameraDialog onPhoto={photo => add([photo])} onClose={() => setCamera(false)} />}
    </>
  )
})

export default FileInput
