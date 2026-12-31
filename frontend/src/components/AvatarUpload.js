import { useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import FileInput from './FileInput'
import PhotoCropper from './PhotoCropper'
import { getFullMediaUrl } from '../config'
import './AvatarUpload.css'

function AvatarUpload ({ currentAvatarUrl, username, onUpload, setToast }) {
  const inputRef = useRef(null)
  const [file, setFile] = useState(null)

  return (
    <>
      <div className='avatar-upload-container'>
        <div
          className='avatar-preview'
          role='button' tabIndex={0} aria-label='Change profile photo'
          onClick={() => inputRef.current.open()}
          onKeyDown={e => {
            if (['Enter', ' '].includes(e.key)) {
              e.preventDefault()
              inputRef.current.open()
            }
          }}
        >
          {currentAvatarUrl ? (
            <img
              src={getFullMediaUrl(currentAvatarUrl)}
              alt={username || 'User avatar'}
              className='avatar-image'
              onError={e => {
                // Fallback to first letter if image fails to load
                e.target.style.display = 'none'
                const placeholder = document.createElement('div')
                placeholder.className = 'avatar-placeholder'
                placeholder.textContent = username?.[0]?.toUpperCase() || '?'
                e.target.parentNode.insertBefore(placeholder, e.target)
              }}
            />
          ) : (
            <div className='avatar-placeholder'>
              {username?.[0]?.toUpperCase() || '?'}
            </div>
          )}
          <div className='avatar-overlay'>
            <Camera size={20} />
            <span>{currentAvatarUrl ? 'Change' : 'Upload'}</span>
          </div>
        </div>
        <FileInput ref={inputRef} accept='image/*' onFile={setFile} />
      </div>
      {file && <PhotoCropper file={file} onSave={onUpload} onClose={() => setFile(null)} setToast={setToast} />}
    </>
  )
}

export default AvatarUpload
