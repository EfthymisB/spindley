export const VIDEO_QUALITY_PRESETS = {
  low_5fps: {
    label: 'Low (360p 5fps) - Best for mobile',
    constraints: {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 5, max: 5 }
    },
    maxBitrate: 100000 // 100 kbps
  },
  low_15fps: {
    label: 'Low (360p 15fps) - Best for mobile',
    constraints: {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 15, max: 15 }
    },
    maxBitrate: 175000 // 250 kbps
  },
  low_24fps: {
    label: 'Low (360p 24fps) - Best for mobile',
    constraints: {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 24, max: 24 }
    },
    maxBitrate: 250000 // 250 kbps
  },
  medium: {
    label: 'Medium (480p) - Balanced',
    constraints: {
      width: { ideal: 854 },
      height: { ideal: 480 },
      frameRate: { ideal: 24, max: 24 }
    },
    maxBitrate: 500000 // 500 kbps
  },
  high_15fps: {
    label: 'High (720p 15fps) - Desktop only',
    constraints: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 15, max: 15 }
    },
    maxBitrate: 750000 // 750 Kbps
  },
  high_30fps: {
    label: 'High (720p 30fps) - Desktop only',
    constraints: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 }
    },
    maxBitrate: 1500000 // 1.5 Mbps
  },
  auto: {
    label: 'Auto - Adapts to device',
    constraints: null // Will be determined dynamically
  }
}

// Shared screens. The browser lowers them further on a weak connection.
export const SCREEN_QUALITY_PRESETS = {
  auto: {
    label: 'Auto (1080p 15fps) - Sharp text',
    constraints: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 15 } },
    maxBitrate: 1500000,
    hint: 'detail'
  },
  low: {
    label: 'Low (720p 5fps) - Saves data',
    constraints: { width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 5 } },
    maxBitrate: 400000,
    hint: 'detail'
  },
  high: {
    label: 'High (1080p 30fps) - For video',
    constraints: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } },
    maxBitrate: 3000000,
    hint: 'motion'
  }
}

export const detectOptimalQuality = () => {
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  const isSlowConnection =
    navigator.connection?.effectiveType === '3g' ||
    navigator.connection?.effectiveType === '2g'

  if (isMobile || isSlowConnection) {
    return 'low_15fps'
  }

  // Check CPU cores
  const cores = navigator.hardwareConcurrency || 2
  if (cores <= 4) {
    return 'medium'
  }

  return 'high_15fps'
}

export const limitVideoBitrate = async (
  pc,
  quality,
  maxBitrate = VIDEO_QUALITY_PRESETS[quality === 'auto' ? detectOptimalQuality() : quality].maxBitrate
) => {
  const sender = pc?.getSenders().find(s => s.track?.kind === 'video')
  const params = sender?.getParameters()
  if (!params?.encodings?.length) return
  params.encodings.forEach(encoding => { encoding.maxBitrate = maxBitrate })
  await sender.setParameters(params)
}

export const getVideoConstraints = (quality, facingMode = 'user') => {
  if (quality === 'auto') {
    quality = detectOptimalQuality()
  }

  const preset = VIDEO_QUALITY_PRESETS[quality]

  return {
    ...preset.constraints,
    facingMode
  }
}
