import React, { useState, useEffect } from 'react'
import Login from './components/Login'
import Chat from './components/Chat'
import './App.css'

function App () {
  const [user, setUser] = useState(null)

  useEffect(() => {
    // Check if user is already logged in
    const token = localStorage.getItem('token')
    const userId = localStorage.getItem('userId')
    const username = localStorage.getItem('username')

    if (token && userId && username) {
      setUser({ userId: parseInt(userId), username, token })
    }
  }, [])

  const handleLogin = userData => {
    setUser(userData)
  }

  const handleLogout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('userId')
    localStorage.removeItem('username')
    setUser(null)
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
          />
          <button onClick={handleLogout} className='logout-button'>
            Logout
          </button>
        </>
      )}
    </div>
  )
}

export default App
