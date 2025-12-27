export const VIDEO_QUALITY_PRESETS = {
  low: {
    label: 'Low (360p) - Best for mobile',
    constraints: {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 15, max: 15 }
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
  high: {
    label: 'High (720p) - Desktop only',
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

export const detectOptimalQuality = () => {
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
  const isSlowConnection =
    navigator.connection?.effectiveType === '3g' ||
    navigator.connection?.effectiveType === '2g'

  if (isMobile || isSlowConnection) {
    return 'low'
  }

  // Check CPU cores
  const cores = navigator.hardwareConcurrency || 2
  if (cores <= 4) {
    return 'medium'
  }

  return 'high'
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
