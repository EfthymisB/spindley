import cryptoService from './services/crypto'
import { render, screen, waitFor } from '@testing-library/react'
import App from './App'
import { getCurrentUser } from './services/api'

vi.mock('./components/Chat', () => ({ default: ({ username }) => <div>Chat for {username}</div> }))
vi.mock('./components/Login', () => ({ default: () => <div>Sign in</div> }))
vi.mock('./services/crypto', () => ({
  default: { hasKeys: vi.fn(async () => true), roomVersions: new Map(), clearMessageCache: vi.fn() }
}))
vi.mock('./services/api', () => ({
  getCurrentUser: vi.fn()
}))

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('userId', '99')
  localStorage.setItem('username', 'unverified')
  localStorage.setItem('token', 'stored')
  localStorage.setItem('e2ee_verified', 'true')
})

test('restores only the server-confirmed identity', async () => {
  getCurrentUser.mockResolvedValue({ data: { id: 1, username: 'alice', has_key: true } })
  render(<App />)
  expect(await screen.findByText('Chat for alice')).toBeInTheDocument()
  expect(screen.queryByText('Chat for unverified')).toBeNull()
})

test('clears invalid credentials without entering chat', async () => {
  getCurrentUser.mockRejectedValue({ response: { status: 401 } })
  render(<App />)
  await waitFor(() => expect(localStorage.getItem('token')).toBeNull())
  expect(await screen.findByText('Sign in')).toBeInTheDocument()
})

test('an account that was reset sets up new keys first, also on a device with the old ones', async () => {
  getCurrentUser.mockResolvedValue({ data: { id: 1, username: 'alice', has_key: false } })
  render(<App />)
  expect(await screen.findByText('Sign in')).toBeInTheDocument()
  expect(screen.queryByText('Chat for alice')).toBeNull()
})

test('a valid cookie alone cannot open chat on a device missing its keys', async () => {
  getCurrentUser.mockResolvedValue({ data: { id: 1, username: 'alice', has_key: true } })
  cryptoService.hasKeys.mockResolvedValueOnce(false)
  render(<App />)
  expect(await screen.findByText('Sign in')).toBeInTheDocument()
  expect(screen.queryByText('Chat for alice')).toBeNull()
})
