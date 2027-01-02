import { Layers } from 'lucide-react'
import { useDecryptedFile } from '../utils/decryptedFile'
import './PhotoStack.css'

function Photo ({ photo }) {
  const file = useDecryptedFile(photo.media_thumbnail_url || photo.media_url, photo.room.name, 'image/jpeg')
  return <img src={file?.url} alt='' style={{ aspectRatio: `${photo.media_width || 4} / ${photo.media_height || 3}` }} />
}

// Photos that were sent together. The first one is on top
function PhotoStack ({ photos, time, onOpen }) {
  return (
    <button type='button' className='photo-stack' aria-label={`View ${photos.length} photos`} onClick={onOpen}>
      {photos.slice(0, 3).map(photo => <Photo key={photo.id} photo={photo} />)}
      {time}
    </button>
  )
}

export function StackToggle ({ count, open, onToggle }) {
  return (
    <button type='button' className='photo-stack-toggle' aria-expanded={open}
      title={open ? 'Show as a stack' : 'Show one by one'} onClick={onToggle}>
      <Layers size={14} /> {count} photos
    </button>
  )
}

export default PhotoStack
