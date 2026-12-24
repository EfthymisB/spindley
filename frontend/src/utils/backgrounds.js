const files = import.meta.glob('../assets/backgrounds/*.webp', { eager: true, query: '?url', import: 'default' })

// Seamless tiles, drawn for this app. The server stores the id.
export const BACKGROUNDS = [
  { id: null, name: 'Plain' },
  { id: 'threads', name: 'Threads' },
  { id: 'garden', name: 'Night garden' },
  { id: 'sea', name: 'Deep sea' },
  { id: 'orbit', name: 'Orbit' },
  { id: 'cafe', name: 'Café' },
  { id: 'town', name: 'Little town' },
  { id: 'contours', name: 'Contours' },
  { id: 'weave', name: 'Weave' }
]

export const backgroundImage = id => {
  const file = files[`../assets/backgrounds/${id}.webp`]
  return file && `url("${file}")`
}
