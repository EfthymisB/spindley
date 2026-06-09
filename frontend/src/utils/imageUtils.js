import * as pdfjsLib from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs'
// pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker

/**
 * Generate a thumbnail from an image file
 * @param {File} file - The original image file
 * @param {number} maxWidth - Maximum width for the thumbnail (default: 80)
 * @returns {Promise<Blob>} - The thumbnail as a Blob
 */
const generateImageThumbnailAndGetMetadata = async (file, maxWidth = 80) => {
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
              resolve([
                blob,
                { media_width: img.width, media_height: img.height }
              ])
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
const generateVideoThumbnailAndGetMetadata = async (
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
      const targetTime = Math.min(
        seekTime,
        video.duration * 0.1,
        video.duration
      )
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
            resolve([
              blob,
              {
                media_width: video.videoWidth,
                media_height: video.videoHeight,
                media_duration: video.duration
              }
            ])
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

const generatePdfThumbnailAndGetMetadata = async (
  file,
  maxWidth = 80,
  fromMage = 1
) => {
  try {
    const pdf = await pdfjsLib.getDocument({
      data: await file.arrayBuffer()
    }).promise

    const page = await pdf.getPage(fromMage)

    // Base viewport
    const viewport = page.getViewport({ scale: 1 })

    // Scale to match maxWidth (like your image code)
    const scale = Math.min(maxWidth / viewport.width, 1.5)
    const scaledViewport = page.getViewport({ scale })

    const canvas = document.createElement('canvas')
    canvas.width = scaledViewport.width
    canvas.height = scaledViewport.height / 2

    const ctx = canvas.getContext('2d')

    await page.render({
      canvasContext: ctx,
      viewport: scaledViewport
    }).promise

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        b =>
          b ? resolve(b) : reject(new Error('Failed to generate thumbnail')),
        'image/jpeg',
        0.8
      )
    })

    // Cleanup
    canvas.width = 0
    canvas.height = 0

    return [blob, { media_pages: pdf.numPages }]
  } catch (err) {
    throw new Error(`PDF thumbnail failed: ${err.message}`)
  }
}

const generateTxtThumbnailAndGetMetadata = async (file, maxWidth = 80) => {
  const text = (await file.text()).split('\n').slice(0, 4)

  const canvas = document.createElement('canvas')
  canvas.width = maxWidth
  canvas.height = 60

  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.fillStyle = '#000'
  ctx.font = '10px monospace'

  text.forEach((line, i) => {
    ctx.fillText(line, 4, 12 + i * 12)
  })

  return new Promise((res, rej) =>
    canvas.toBlob(b => (b ? res([b, {}]) : rej()), 'image/jpeg', 0.8)
  )
}

const generateThumbnailAndGetMetadata = async (
  file,
  mediaTypes,
  maxWidth = 80,
  page = 1
) => {
  let thumbnailBlob = null
  let file_metadata = {}

  if (mediaTypes.image_types.includes(file.type)) {
    return await generateImageThumbnailAndGetMetadata(file, maxWidth)
  } else if (mediaTypes.video_types.includes(file.type)) {
    return await generateVideoThumbnailAndGetMetadata(file, maxWidth, page)
  } else if (file.type === 'application/pdf') {
    return await generatePdfThumbnailAndGetMetadata(file, maxWidth)
  } else if (file.type === 'text/plain') {
    return await generateTxtThumbnailAndGetMetadata(file, maxWidth)
  } else {
    return [thumbnailBlob, file_metadata]
  }
}

export default generateThumbnailAndGetMetadata
