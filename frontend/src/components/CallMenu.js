import { useEffect, useState } from 'react'
import { getOutputs } from '../utils/callDevices'

// Menu of a running call. Sections are { title, options: [{ key, label, active, choose }] }
export function CallMenu ({ sections, note, onClose }) {
  return (
    <div className='call-menu'>
      {sections.map(({ title, options }) => (
        <div key={title} role='group' aria-label={title}>
          <div className='call-menu-title'>{title}</div>
          {options.map(option => (
            <button
              key={option.key}
              className={`quality-option ${option.active ? 'active' : ''}`}
              aria-pressed={option.active}
              onClick={() => {
                onClose()
                if (!option.active) option.choose()
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      ))}
      {note && <p className='call-menu-note'>{note}</p>}
    </div>
  )
}

// Choice of devices for the 'audio' or 'video' track of a call. Audio includes where the sound plays.
export function DeviceMenu ({ track, onChoose, output, onClose }) {
  const [devices, setDevices] = useState(null)

  useEffect(() => {
    const load = async () => setDevices(await navigator.mediaDevices.enumerateDevices())
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])

  if (!track || !devices) return null

  const isAudio = track.kind === 'audio'
  const name = isAudio ? 'Microphone' : 'Camera'
  const outputs = isAudio ? getOutputs(devices) : []
  const current = outputs.some(d => d.deviceId === output?.id) ? output.id : ''
  const sections = [{
    title: name,
    options: devices
      .filter(d => d.kind === track.kind + 'input' && d.deviceId)
      .map((d, i) => ({
        key: d.deviceId,
        label: d.label || `${name} ${i + 1}`,
        active: track.getSettings().deviceId === d.deviceId,
        choose: () => onChoose(d.deviceId)
      }))
  }]
  if (outputs.length) {
    sections.push({
      title: 'Sound output',
      options: [{ deviceId: '', label: 'System default' }, ...outputs].map((d, i) => ({
        key: d.deviceId,
        label: d.label || `Output ${i}`,
        active: current === d.deviceId,
        choose: () => output.set(d.deviceId)
      }))
    })
  }

  return (
    <CallMenu
      sections={sections}
      note={
        isAudio && !outputs.length &&
        'This browser has no separate sound output choice. Choosing a headset or speakerphone above usually moves the sound too.'
      }
      onClose={onClose}
    />
  )
}
