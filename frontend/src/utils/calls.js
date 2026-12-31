import { registerPlugin } from '@capacitor/core'
import { android } from './notifications'

const native = registerPlugin('Calls')
const holders = new Set()

// Android silences the microphone in the background unless the app says that a call is going on.
// Start it once the microphone works. A direct call that rings during a room call must not end it, so each has its own name.
export const holdCall = name => {
  if (!android) return
  holders.add(name)
  native.start().catch(err => console.warn('The call may stop in the background:', err.message))
}

export const releaseCall = name => {
  if (holders.delete(name) && !holders.size) native.stop().catch(console.error)
}

// 'opened' from a ringing notification with { id, answer }, or 'hangup' from the one of a call
export const onCallAction = (action, handler) => {
  if (!android) return
  const listener = native.addListener(action, handler)
  return () => { listener.then(handle => handle.remove()) }
}
