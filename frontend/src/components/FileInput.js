import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { Camera, FolderOpen, Video } from 'lucide-react'
import { Dialog } from './Feedback'
import { android } from '../utils/notifications'

// Browsers offer the camera themselves. The Android app only opens it when it is asked for
const FileInput = forwardRef(({ accept, video, onFile }, ref) => {
  const inputRef = useRef(null)
  const [asking, setAsking] = useState(false)

  const open = (type, camera) => {
    const input = inputRef.current
    input.accept = type
    if (camera) input.setAttribute('capture', 'environment')
    else input.removeAttribute('capture')
    input.click()
    setAsking(false)
  }

  useImperativeHandle(ref, () => ({ open: () => android ? setAsking(true) : open(accept) }))

  return (
    <>
      <input ref={inputRef} type='file' accept={accept} style={{ display: 'none' }}
        onChange={event => {
          const file = event.target.files[0]
          event.target.value = ''
          if (file) onFile(file)
        }} />
      {asking && (
        <Dialog title={video ? 'Add a file' : 'Choose a photo'} onClose={() => setAsking(false)}>
          <div className='message-sheet'>
            <button type='button' onClick={() => open('image/*', true)}><Camera size={20} /> Take a photo</button>
            {video && <button type='button' onClick={() => open('video/*', true)}><Video size={20} /> Record a video</button>}
            <button type='button' onClick={() => open(accept)}>
              <FolderOpen size={20} /> {video ? 'Photo, video or file' : 'Photo library'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
})

export default FileInput
