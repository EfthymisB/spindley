import { saveFile } from './saveFile'

const { native } = vi.hoisted(() => ({
  native: { create: vi.fn(), write: vi.fn(), finish: vi.fn(), cancel: vi.fn() }
}))
vi.mock('@capacitor/core', async original => ({ ...await original(), registerPlugin: () => native }))

beforeEach(() => {
  vi.resetAllMocks()
  native.create.mockResolvedValue({ chosen: true })
})

it('writes every part of a large file in order', async () => {
  const bytes = Uint8Array.from({ length: 2.5 * 1024 * 1024 }, (_, i) => i % 251)
  expect(await saveFile(new Blob([bytes], { type: 'image/png' }), 'photo.png')).toBe(true)
  expect(native.create).toHaveBeenCalledWith({ name: 'photo.png', type: 'image/png' })
  const saved = Buffer.concat(native.write.mock.calls.map(([{ data }]) => Buffer.from(data, 'base64')))
  expect(saved.equals(Buffer.from(bytes))).toBe(true)
  expect(native.finish).toHaveBeenCalledOnce()
})

it('writes nothing after a cancel, and removes a file that failed half way', async () => {
  native.create.mockResolvedValueOnce({ chosen: false })
  expect(await saveFile(new Blob(['x']), 'a')).toBe(false)
  expect(native.write).not.toHaveBeenCalled()
  native.write.mockRejectedValue(new Error('disk full'))
  await expect(saveFile(new Blob(['x']), 'a')).rejects.toThrow('disk full')
  expect(native.cancel).toHaveBeenCalledOnce()
})
