import { registerPlugin } from '@capacitor/core'

const memo = registerPlugin('VoiceMemo')

// MediaRecorder emits streaming WebM without a seek index. Repackage the Opus
// packets in memory so Android can resume at the correct playback position.
async function indexedMemo (blob) {
  const { BlobSource, BufferTarget, Conversion, Input, Output, WEBM, WebMOutputFormat } = await import('mediabunny')
  const input = new Input({ source: new BlobSource(blob), formats: [WEBM] })
  try {
    const target = new BufferTarget()
    const output = new Output({ format: new WebMOutputFormat(), target })
    const conversion = await Conversion.init({ input, output, tracks: 'primary' })
    await conversion.execute()
    return new Blob([target.buffer], { type: 'audio/webm' })
  } finally {
    input.dispose()
  }
}

export function nativeMemo (blob, onPlaying, onTime, onError) {
  let id, timer, indexed, position = 0, speed = 1
  const pause = () => {
    if (!id) return
    clearTimeout(timer)
    memo.control({ id, stop: true }).catch(onError)
    id = null
    onPlaying(false)
  }
  const poll = async token => {
    if (id !== token) return
    try {
      const state = await memo.control({ id })
      if (id !== token) return
      position = state.position ?? 0
      onTime(position / 1000)
      if (state.position == null) return pause()
      timer = setTimeout(() => poll(token), 100)
    } catch (error) {
      if (id === token) { pause(); onError(error) }
    }
  }
  return {
    pause,
    get paused () { return !id },
    get currentTime () { return position / 1000 },
    set currentTime (seconds) {
      position = Math.round(seconds * 1000)
      if (id) memo.control({ id, position }).catch(onError)
    },
    set playbackRate (value) {
      speed = value
      if (id) memo.control({ id, speed }).catch(onError)
    },
    async play () {
      const token = crypto.randomUUID()
      id = token
      onPlaying(true)
      try {
        indexed ??= await indexedMemo(blob)
        if (id !== token) return
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(indexed)
        })
        if (id !== token) return
        await memo.play({ id, data, position, speed })
        poll(token)
      } catch (error) {
        if (id === token) { pause(); onError(error) }
      }
    }
  }
}
