import React, { useState } from 'react'
import { login, register } from '../services/api'
import './Login.css'

function Login ({ onLogin }) {
  const [isRegister, setIsRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')

    try {
      let response
      if (isRegister) {
        response = await register(username, email, password)
      } else {
        response = await login(username, password)
      }

      const {
        access_token,
        user_id,
        username: returnedUsername
      } = response.data
      localStorage.setItem('token', access_token)
      localStorage.setItem('userId', user_id)
      localStorage.setItem('username', returnedUsername)

      onLogin({
        userId: user_id,
        username: returnedUsername,
        token: access_token
      })
    } catch (err) {
      setError(err.response?.data?.detail || 'Authentication failed')
    }
  }

  return (
    <div className='login-container'>
      <div className='login-box'>
        <h2>{isRegister ? 'Register' : 'Login'}</h2>
        <form onSubmit={handleSubmit}>
          <input
            type='text'
            placeholder='Username'
            value={username}
            onChange={e => setUsername(e.target.value)}
            required
          />
          {isRegister && (
            <input
              type='email'
              placeholder='Email'
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />
          )}
          <input
            type='password'
            placeholder='Password'
            value={password}
            onChange={e => setPassword(e.target.value)}
            required
          />
          {error && <div className='error'>{error}</div>}
          <button type='submit'>{isRegister ? 'Register' : 'Login'}</button>
        </form>
        <p>
          {isRegister ? 'Already have an account?' : "Don't have an account?"}
          <button
            onClick={() => setIsRegister(!isRegister)}
            className='link-button'
          >
            {isRegister ? 'Login' : 'Register'}
          </button>
        </p>
      </div>
    </div>
  )
}

export default Login
