import { newerVersion } from './AppUpdate'

const { getInfo } = vi.hoisted(() => ({ getInfo: vi.fn() }))
vi.mock('@capacitor/app', () => ({ App: { getInfo } }))

it('offers only a newer release, and nothing to a debug build', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ version: 20 }) })))
  const offered = []
  for (const build of ['1', '19', '20', '21']) {
    getInfo.mockResolvedValue({ build })
    offered.push(await newerVersion())
  }
  expect(offered).toEqual([false, true, false, false])
  fetch.mockResolvedValue({ ok: false }) // No app on the server
  getInfo.mockResolvedValue({ build: '19' })
  expect(await newerVersion()).toBe(false)
  vi.unstubAllGlobals()
})
