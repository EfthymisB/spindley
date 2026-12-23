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

const screenPreset = (label, width, height, fps, maxBitrate) => ({
  label,
  constraints: { width: { max: width }, height: { max: height }, frameRate: { max: fps } },
  maxBitrate,
  // On a weak connection 'detail' keeps text sharp, 'motion' keeps video smooth
  hint: fps > 10 ? 'motion' : 'detail'
})

// Shared screens. A screen smaller than the choice is sent at its own size.
export const SCREEN_QUALITY_PRESETS = {
  hd_10: screenPreset('HD 10fps', 1280, 720, 10, 800000),
  hd_30: screenPreset('HD 30fps', 1280, 720, 30, 1500000),
  fhd_10: screenPreset('FHD 10fps', 1920, 1080, 10, 1500000),
  fhd_30: screenPreset('FHD 30fps', 1920, 1080, 30, 3000000),
  qhd_10: screenPreset('QHD 10fps', 2560, 1440, 10, 2500000),
  qhd_30: screenPreset('QHD 30fps', 2560, 1440, 30, 5000000),
  uhd_10: screenPreset('UHD 10fps', 3840, 2160, 10, 5000000),
  uhd_30: screenPreset('UHD 30fps', 3840, 2160, 30, 10000000)
}

// Auto moves along these. The browser's bandwidth estimate stops at about twice the
// current limit, so a step may not need more than that or it is never reached.
export const AUTO_SCREEN_STEPS = ['hd_10', 'fhd_10', 'fhd_30', 'qhd_30']
// FHD 30fps
export const AUTO_SCREEN_START = { step: 2, ceiling: AUTO_SCREEN_STEPS.length - 1 }

// Next state of Auto. bandwidth is in bits per second, undefined when the browser does not tell.
export const nextAutoScreen = ({ step, ceiling }, bandwidth, cpuLimited) => {
  const rate = index => SCREEN_QUALITY_PRESETS[AUTO_SCREEN_STEPS[index]].maxBitrate
  const lower = Math.max(step - 1, 0)
  // The computer will not get faster, so do not climb back
  if (cpuLimited) return { step: lower, ceiling: lower }
  if (bandwidth < rate(step) * 0.7) return { step: lower, ceiling }
  if (step < ceiling && bandwidth >= rate(step + 1) * 0.9) return { step: step + 1, ceiling }
  return { step, ceiling }
}

// What the connection to one person carries, and whether this computer keeps up
export const readVideoLimits = async pc => {
  const stats = [...(await pc.getStats()).values()]
  return {
    bandwidth: stats.find(s => s.type === 'candidate-pair' && s.nominated && s.availableOutgoingBitrate)
      ?.availableOutgoingBitrate,
    cpuLimited: stats.some(s => s.type === 'outbound-rtp' && s.kind === 'video' && s.qualityLimitationReason === 'cpu')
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
