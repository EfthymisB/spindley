/**
 * Generate a thumbnail from an image file
 * @param {File} file - The original image file
 * @param {number} maxWidth - Maximum width for the thumbnail (default: 80)
 * @returns {Promise<Blob>} - The thumbnail as a Blob
 */
export const generateImageThumbnail = async (file, maxWidth = 80) => {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const reader = new FileReader()

    reader.onload = e => {
      img.src = e.target.result

      img.onload = () => {
        // Calculate dimensions maintaining aspect ratio
        let width = img.width
        let height = img.height

        if (width > maxWidth) {
          height = (height * maxWidth) / width
          width = maxWidth
        }

        // Create canvas and draw resized image
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height

        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, width, height)

        // Convert to blob (JPEG with 0.8 quality for smaller size)
        canvas.toBlob(
          blob => {
            if (blob) {
              resolve(blob)
            } else {
              reject(new Error('Failed to generate thumbnail'))
            }
          },
          'image/jpeg',
          0.8
        )
      }

      img.onerror = () => {
        reject(new Error('Failed to load image'))
      }
    }

    reader.onerror = () => {
      reject(new Error('Failed to read file'))
    }

    reader.readAsDataURL(file)
  })
}

/**
 * Generate a thumbnail from a video file
 * @param {File} file - The original video file
 * @param {number} maxWidth - Maximum width for the thumbnail (default: 80)
 * @param {number} seekTime - Time in seconds to capture frame (default: 1)
 * @returns {Promise<Blob>} - The thumbnail as a Blob
 */
export const generateVideoThumbnail = async (
  file,
  maxWidth = 80,
  seekTime = 1
) => {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')

    video.preload = 'metadata'
    video.muted = true

    video.onloadedmetadata = () => {
      // Seek to the desired time (or 1 second, or 10% into video)
      const targetTime = Math.min(seekTime, video.duration * 0.1, video.duration)
      video.currentTime = targetTime
    }

    video.onseeked = () => {
      // Calculate dimensions maintaining aspect ratio
      let width = video.videoWidth
      let height = video.videoHeight

      if (width > maxWidth) {
        height = (height * maxWidth) / width
        width = maxWidth
      }

      // Set canvas size and draw video frame
      canvas.width = width
      canvas.height = height
      ctx.drawImage(video, 0, 0, width, height)

      // Convert to blob
      canvas.toBlob(
        blob => {
          // Clean up
          URL.revokeObjectURL(video.src)

          if (blob) {
            resolve(blob)
          } else {
            reject(new Error('Failed to generate video thumbnail'))
          }
        },
        'image/jpeg',
        0.8
      )
    }

    video.onerror = () => {
      URL.revokeObjectURL(video.src)
      reject(new Error('Failed to load video'))
    }

    // Create object URL and load video
    video.src = URL.createObjectURL(file)
  })
}
