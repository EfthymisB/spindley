import cryptoService from './services/crypto'
import React, { useState, useEffect } from 'react'
import Login from './components/Login'
import Chat from './components/Chat'
import { getCurrentUser } from './services/api'
import { getApiUrl } from './config'
import { clearPreviews } from './utils/notifications'
import './App.css'
import { Capacitor } from '@capacitor/core'
import { LaunchIntro } from './motion/Loading'

function App () {
  const [user, setUser] = useState(null)

  const [checking, setChecking] = useState(true)

  useEffect(() => {
    let cancelled = false
    for (const key of ['token', 'userId', 'username', 'e2ee_verified']) localStorage.removeItem(key)
    getCurrentUser().then(async ({ data }) => {
      if (cancelled || !data.has_key || !(await cryptoService.hasKeys(data.id))) return
      if (!cancelled) setUser({ userId: data.id, username: data.username })
    }).catch(() => {
      if (!cancelled) setUser(null)
    }).finally(() => {
      if (!cancelled) setChecking(false)
    })
    return () => { cancelled = true }
  }, [])

  const handleLogout = (scope = 'local') => {
    if (user && scope !== 'local') {
      const url = getApiUrl() + '/logout'
      setChecking(true)
      fetch(url, {
        method: 'POST', keepalive: true,
        credentials: 'include', headers: { 'X-Chat-Request': '1' }
      }).then(response => {
        if (!response.ok && response.status !== 401) throw new Error()
      }).catch(() => {
        window.alert('Sign-out could not be confirmed. Clear site cookies on this device before leaving it unattended.')
      }).finally(() => setChecking(false))
    }
    clearPreviews().catch(error => console.error('Could not remove message previews:', error))
    cryptoService.accountId = null
    cryptoService.keyPair = null
    cryptoService.groupKeys = Object.create(null)
    cryptoService.groupKeyHistory = Object.create(null)
    cryptoService.roomVersions.clear()
    cryptoService.clearMessageCache()
    setUser(null)
  }

  return (
    <div className='App'>
      {Capacitor.isNativePlatform() && <LaunchIntro ready={!checking} />}
      {checking ? null : !user ? (
        <Login onLogin={setUser} />
      ) : (
        <>
          <Chat
            username={user.username}
            userId={user.userId}
            onLogout={handleLogout}
          />
        </>
      )}
    </div>
  )
}

export default App
