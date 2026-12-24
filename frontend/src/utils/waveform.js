const BARS = 40
// Below this even the loudest part counts as silence, so background noise does not fill the waveform
const QUIET = 0.02

export const loudness = samples =>
  Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / (samples.length || 1))

// Loudness of each part of the sound, where 1 is the loudest part
export const toBars = (samples, count = BARS) => {
  const size = samples.length / count
  const levels = Array.from({ length: count }, (_, i) =>
    loudness(samples.subarray(Math.floor(i * size), Math.floor((i + 1) * size))))
  const loudest = Math.max(QUIET, ...levels)
  return levels.map(level => level / loudest)
}

export const NO_WAVEFORM = { bars: Array(BARS).fill(0), duration: 0 }

// Read on the device from the decrypted sound: the server never sees it, and older memos have one too
export const readWaveform = async blob => {
  // The lowest rate browsers must support, which keeps long memos small in memory
  const context = new OfflineAudioContext(1, 1, 8000)
  const audio = await context.decodeAudioData(await blob.arrayBuffer())
  return { bars: toBars(audio.getChannelData(0)), duration: audio.duration }
}
