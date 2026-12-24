import { useEffect } from 'react'
import { getVideoConstraints } from './videoQuality'

// Microphone and camera picked in a call, used again until the page reloads
const chosen = {}

const getConstraints = (kind, quality, deviceId) => ({
  ...(kind === 'audio'
    ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    : getVideoConstraints(quality, 'user')),
  ...(deviceId && { deviceId: { exact: deviceId }, facingMode: undefined })
})

// Constraints for the picked device, unless it is unplugged
export const chosenConstraints = async (kind, quality) => {
  const devices = await navigator.mediaDevices.enumerateDevices()
  const plugged = devices.some(device => device.deviceId === chosen[kind])
  return getConstraints(kind, quality, plugged ? chosen[kind] : undefined)
}

// Stops a microphone or camera and opens another, or the same one again when that fails
export const replaceDevice = async (oldTrack, deviceId, quality, oldQuality) => {
  const { kind } = oldTrack
  const open = (id, q) =>
    navigator.mediaDevices.getUserMedia({ [kind]: getConstraints(kind, q, id) })
  const oldId = oldTrack.getSettings().deviceId
  // Phones can only open one camera at a time
  oldTrack.stop()
  const stream = await open(deviceId, quality).catch(err => {
    console.error('Failed to switch device:', err)
    alert(`Could not switch the ${kind === 'audio' ? 'microphone' : 'camera'}.`)
    return open(oldId, oldQuality)
  })
  const [track] = stream.getTracks()
  // Stay muted or hidden
  track.enabled = oldTrack.enabled
  chosen[kind] = track.getSettings().deviceId
  return track
}

// Safari has setSinkId, but it can leave the sound of calls where it was: https://bugs.webkit.org/show_bug.cgi?id=320087
const canPickOutput =
  'setSinkId' in HTMLMediaElement.prototype && !navigator.vendor.startsWith('Apple')

// Without the entries that follow the system's setting, although they carry the name of a device
export const getOutputs = devices =>
  canPickOutput
    ? devices.filter(d => d.kind === 'audiooutput' && !['', 'default', 'communications'].includes(d.deviceId))
    : []

// Plays an element on the picked output, or on the default one while that is unplugged
export const useOutput = (elementRef, outputId, stream) => {
  useEffect(() => {
    if (!canPickOutput || !elementRef.current) return
    let active = true
    const apply = async () => {
      const outputs = getOutputs(await navigator.mediaDevices.enumerateDevices())
      const id = outputs.some(d => d.deviceId === outputId) ? outputId : ''
      const element = elementRef.current
      if (!active || !element) return
      // When the system switches to another device, Chromium can move the sound there and still report
      // the picked one. Setting the same one again does nothing, so leave it first.
      if (id && element.sinkId === id) await element.setSinkId('')
      if (active) await element.setSinkId(id)
    }
    const update = () =>
      apply().catch(err => console.error('Failed to switch sound output:', err))
    update()
    navigator.mediaDevices.addEventListener('devicechange', update)
    return () => {
      active = false
      navigator.mediaDevices.removeEventListener('devicechange', update)
    }
  }, [outputId, stream])
}
