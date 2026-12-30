import api, { login, register, getEncryptedPrivateKey, setupTOTP } from './api'

afterEach(() => vi.restoreAllMocks())

it('rejects the bundled HTML fallback before starting account setup', async () => {
  const fallback = { status: 200, data: '<html></html>' }
  vi.spyOn(api, 'post').mockResolvedValue(fallback)
  vi.spyOn(api, 'get').mockResolvedValue(fallback)
  for (const request of [login, register, getEncryptedPrivateKey, setupTOTP]) {
    await expect(request()).rejects.toThrow('Unexpected chat server response')
  }
})

it('preserves an existing account challenge', async () => {
  const data = { user_id: 42, username: 'demo', requires_totp: true }
  vi.spyOn(api, 'post').mockResolvedValue({ data })
  await expect(login('demo', 'dummy')).resolves.toEqual({ data })
})
