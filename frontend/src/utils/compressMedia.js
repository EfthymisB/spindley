// Runs on this device, because the server only ever sees encrypted files.
const IMAGE_SIDE = 1920
const VIDEO_SIDE = 1280
const SMALL_IMAGE = 200 * 1024 // Not worth losing quality

// Other images may be animated
export const canCompress = file =>
  (['image/jpeg', 'image/png'].includes(file.type) && file.size > SMALL_IMAGE) ||
  file.type.startsWith('video/')

const compressImage = async file => {
  const image = await createImageBitmap(file)
  const scale = Math.min(1, IMAGE_SIDE / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  // PNG can be transparent, which JPEG cannot store
  const type = file.type === 'image/png' ? 'image/webp' : 'image/jpeg'
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.8))
  // Safari cannot write WebP and returns another type
  return blob?.type === type ? blob : null
}

const compressVideo = async (file, onProgress, signal) => {
  const {
    BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output,
    MATROSKA, MP4, QTFF, WEBM, QUALITY_MEDIUM
  } = await import('mediabunny')
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return null
    const width = await track.getDisplayWidth()
    const height = await track.getDisplayHeight()
    const target = new BufferTarget()
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat(), target }),
      tracks: 'primary',
      // H.264 plays everywhere. The sound is copied when MP4 can hold it.
      video: {
        ...(width >= height
          ? { width: Math.min(width, VIDEO_SIDE) }
          : { height: Math.min(height, VIDEO_SIDE) }),
        codec: 'avc',
        quality: QUALITY_MEDIUM,
        forceTranscode: true
      }
    })
    // Never lose the picture or the sound
    const types = conversion.utilizedTracks.map(used => used.type)
    const hasSound = Boolean(await input.getPrimaryAudioTrack())
    if (!conversion.isValid || !types.includes('video') || (hasSound && !types.includes('audio'))) return null
    conversion.onProgress = onProgress
    const cancel = () => conversion.cancel()
    signal.addEventListener('abort', cancel)
    try {
      if (signal.aborted) return null
      await conversion.execute()
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    return new Blob([target.buffer], { type: 'video/mp4' })
  } finally {
    input.dispose()
  }
}

const EXTENSIONS = { 'image/jpeg': '.jpg', 'image/webp': '.webp', 'video/mp4': '.mp4' }

// Returns the smaller file, or null when the original is the better one to send
export default async function compressMedia (file, onProgress, signal) {
  if (!canCompress(file)) return null
  try {
    const blob = file.type.startsWith('video/')
      ? await compressVideo(file, onProgress, signal)
      : await compressImage(file)
    if (!blob || blob.size >= file.size) return null
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + EXTENSIONS[blob.type], { type: blob.type })
  } catch (err) {
    if (!signal.aborted) console.warn('Sending the original, it cannot be compressed here:', err)
    return null
  }
}
