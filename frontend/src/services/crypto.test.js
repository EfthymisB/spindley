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

test('opens encrypted names of files, also after a key change and in replies', async () => {
  const [oldKey, nextKey] = await Promise.all([newKey(), newKey()])
  const room = { name: 'files' }
  cryptoService.groupKeys = { files: oldKey }
  const name = 'Αποτελέσματα εξετάσεων.pdf'
  const file = { id: 1, room, message_type: 'document', content: 'document', media_filename: null, encrypted_filename: await cryptoService.encryptForGroup(name, 'files') }
  expect(atob(file.encrypted_filename)).not.toContain('.pdf')
  cryptoService.groupKeys = { files: nextKey }
  cryptoService.groupKeyHistory = { files: [oldKey] }
  const reply = { id: 2, room, message_type: 'text', content: await cryptoService.encryptForGroup('Thanks', 'files'), reply_to: file }
  const old = { id: 3, room, message_type: 'image', content: 'image', media_filename: 'old.png', encrypted_filename: null }
  const opened = await cryptoService.decryptGroupMessages([file, reply, old])
  expect(opened[0]).toMatchObject({ content: 'document', media_filename: name })
  expect(opened[1]).toMatchObject({ content: 'Thanks', reply_to: { media_filename: name } })
  expect(opened[2]).toEqual(old)
})
