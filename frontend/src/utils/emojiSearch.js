import data from '@emoji-mart/data/sets/15/facebook.json'

const emojis = Object.values(data.emojis).map(({ id, name, keywords, skins }) => ({
  id,
  native: skins[0].native,
  words: [...id.split(/[_-]/), ...name.split(' '), ...keywords].map(word => word.toLowerCase())
}))

// Best matches first: the emoji's own name, then words that describe it
export const searchEmojis = (query, limit = 5) => {
  const q = query.toLowerCase()
  const byName = emojis.filter(({ id }) => id.startsWith(q)).sort((a, b) => a.id.length - b.id.length)
  const byWord = emojis.filter(e => !e.id.startsWith(q) && e.words.some(word => word.startsWith(q)))
  return [...byName, ...byWord].slice(0, limit)
}
