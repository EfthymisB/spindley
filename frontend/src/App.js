import React, { useState, useEffect } from 'react'
import Login from './components/Login'
import Chat from './components/Chat'
import { setSessionToken, clearSessionToken } from './services/api'
import './App.css'

function App () {
  const [user, setUser] = useState(null)

  useEffect(() => {
    // Check if user is already logged in with verified E2EE
    const token = localStorage.getItem('token')
    const userId = localStorage.getItem('userId')
    const username = localStorage.getItem('username')
    const e2eeVerified = localStorage.getItem('e2ee_verified')

    if (token && userId && username && e2eeVerified === 'true') {
      setUser({ userId: parseInt(userId), username, token, isVerified: true })
    }
    // If not fully verified, don't set user (will show login screen)
  }, [])

  const handleLogin = userData => {
    // Set session token for API calls during E2EE setup
    setSessionToken(userData.token)
    setUser(userData)
  }

  const handleLogout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('userId')
    localStorage.removeItem('username')
    localStorage.removeItem('e2ee_verified')
    clearSessionToken()
    setUser(null)
  }

  const handleE2EEVerified = (userId, username, token) => {
    // Persist credentials to localStorage ONLY after E2EE verification succeeds
    localStorage.setItem('token', token)
    localStorage.setItem('userId', userId)
    localStorage.setItem('username', username)
    localStorage.setItem('e2ee_verified', 'true')

    // Clear session token since we're now using localStorage
    clearSessionToken()

    // Update user state to verified
    setUser({ userId: parseInt(userId), username, token, isVerified: true })
  }

  return (
    <div className='App'>
      {!user ? (
        <Login onLogin={handleLogin} />
      ) : (
        <>
          <Chat
            username={user.username}
            userId={user.userId}
            token={user.token}
            onLogout={handleLogout}
            onE2EEVerified={handleE2EEVerified}
          />
        </>
      )}
    </div>
  )
}

export default App
