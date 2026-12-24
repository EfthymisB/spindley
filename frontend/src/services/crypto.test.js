import cryptoService from './crypto'

const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])

test('keeps the old room key when the page closes while a new one is saved', async () => {
  const [oldKey, nextKey] = await Promise.all([newKey(), newKey()])
  cryptoService.groupKeys = { room: oldKey }
  cryptoService.groupKeyHistory = {}
  const saved = []
  vi.spyOn(cryptoService, 'saveGroupKeyHistory').mockImplementation(async room => saved.push([...cryptoService.groupKeyHistory[room]]))
  vi.spyOn(cryptoService, 'saveGroupKey').mockRejectedValue(new Error('Page closed'))
  await expect(cryptoService.rotateGroupKey('room', nextKey)).rejects.toThrow('Page closed')
  expect(saved).toEqual([[oldKey]])
})
