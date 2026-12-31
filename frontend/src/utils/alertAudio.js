import { Capacitor, registerPlugin } from '@capacitor/core'

const nativeAudio = registerPlugin('AlertAudio')

export function alertAudio (name) {
  if (Capacitor.getPlatform() === 'android') {
    return {
      play: () => nativeAudio.play({ name }),
      pause: () => nativeAudio.stop({ name }).catch(console.error)
    }
  }
  const audio = new Audio(`/audio/${name}.mp3`)
  audio.volume = name === 'message_received' ? 0.5 : 1 // As in AlertAudioPlugin.java
  audio.loop = name === 'call_requested' || name === 'call_received'
  return {
    play () {
      audio.currentTime = 0
      return audio.play()
    },
    pause: () => audio.pause()
  }
}
