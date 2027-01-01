import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import AppUpdate, { newerVersion } from './AppUpdate'

const { getInfo, updater } = vi.hoisted(() => ({ getInfo: vi.fn(), updater: { addListener: vi.fn(), install: vi.fn() } }))
vi.mock('@capacitor/app', () => ({ App: { getInfo, addListener: async () => ({ remove () {} }) } }))
vi.mock('@capacitor/core', () => ({ registerPlugin: () => updater }))
vi.mock('../utils/notifications', () => ({ android: true }))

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

it('shows the download, and the browser as another way when it fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ version: 20 }) })))
  getInfo.mockResolvedValue({ build: '19' })
  let progress, end
  updater.addListener.mockImplementation(async (_, listener) => { progress = listener; return { remove () {} } })
  updater.install.mockImplementation(() => new Promise((resolve, reject) => { end = reject }))
  render(<AppUpdate />)

  for (const code of ['cancelled', undefined]) {
    fireEvent.click(await screen.findByText('Update'))
    await waitFor(() => expect(updater.install).toHaveBeenCalled())
    act(() => progress({ percent: 40 }))
    screen.getByText(/40%/)
    await act(async () => end(Object.assign(new Error('No'), { code })))
    updater.install.mockClear()
  }
  expect(screen.getByText('Download').getAttribute('href')).toBe('/android/spindley.apk')
  vi.unstubAllGlobals()
})
