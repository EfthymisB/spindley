import React, { useState } from 'react'
import {
  login,
  register,
  getEncryptedPrivateKey,
  uploadEncryptedPrivateKey,
  updatePublicKey,
  getTOTPStatus
} from '../services/api'
import cryptoService from '../services/crypto'
import RecoveryPhraseSetup from './RecoveryPhraseSetup'
import TOTPSetup from './TOTPSetup'
import TOTPVerify from './TOTPVerify'
import RecoveryPhraseInput from './RecoveryPhraseInput'
import './Login.css'

function Login ({ onLogin }) {
  const [isRegister, setIsRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  // Setup wizard states
  const [showRecoverySetup, setShowRecoverySetup] = useState(false)
  const [showTOTPSetup, setShowTOTPSetup] = useState(false)
  const [recoveryPhrase, setRecoveryPhrase] = useState('')
  const [pendingAuth, setPendingAuth] = useState(null)

  // Recovery login states
  const [showRecoveryInput, setShowRecoveryInput] = useState(false)
  const [needsRecovery, setNeedsRecovery] = useState(false)

  // 2FA verification state
  const [showTOTPVerify, setShowTOTPVerify] = useState(false)

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')

    try {
      let response
      if (isRegister) {
        response = await register(username, email, password)

        // Store auth data temporarily
        const authData = {
          access_token: response.data.access_token,
          user_id: response.data.user_id,
          username: response.data.username
        }
        setPendingAuth(authData)

        // Set token in localStorage so API calls work during setup
        localStorage.setItem('token', authData.access_token)
        localStorage.setItem('userId', authData.user_id)
        localStorage.setItem('username', authData.username)

        // Start setup wizard flow
        // 1. Generate recovery phrase
        const phrase = cryptoService.generateRecoveryPhrase()
        setRecoveryPhrase(phrase)
        setShowRecoverySetup(true)
      } else {
        // Login flow
        response = await login(username, password)

        const authData = {
          access_token: response.data.access_token,
          user_id: response.data.user_id,
          username: response.data.username
        }

        // Store token temporarily to check for 2FA and encrypted keys
        localStorage.setItem('token', authData.access_token)
        localStorage.setItem('userId', authData.user_id)
        localStorage.setItem('username', authData.username)

        // Initialize IndexedDB to check for existing keys
        if (!cryptoService.db) {
          await cryptoService.initDB()
        }

        // New device - check if device is trusted (skip 2FA)
        const trustedDevice = localStorage.getItem(
          `trusted_device_${authData.user_id}`
        )

        // Check if user has 2FA enabled and device is not trusted
        if (!trustedDevice) {
          try {
            const totpStatus = await getTOTPStatus()
            if (totpStatus.data.totp_enabled) {
              console.log('🔐 2FA enabled, requesting verification...')
              setPendingAuth(authData)
              setShowTOTPVerify(true)
              return
            }
          } catch (err) {
            console.log('Error checking 2FA status:', err)
            throw err
          }
        } else {
          console.log('⏭️ Skipping 2FA - device is trusted')
        }

        // Check if private key exists locally (device already trusted)
        try {
          const localKey = await cryptoService.loadPrivateKey(authData.user_id)
          if (localKey) {
            console.log('✅ Found local keys')
          }
        } catch (err) {
          // Check if user has encrypted private key backup (new device without local keys)
          try {
            const backupResponse = await getEncryptedPrivateKey()
            if (backupResponse.data.has_backup) {
              console.log('🔑 No local keys, prompting for recovery phrase...')
              setPendingAuth(authData)
              setNeedsRecovery(true)
              setShowRecoveryInput(true)
              return
            }
          } catch (err) {
            console.log('No backup found or error checking backup')
            throw err
          }
        }

        // No 2FA or backup needed, complete login
        completeLogin(authData)
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Authentication failed')
    }
  }

  const completeLogin = authData => {
    localStorage.setItem('token', authData.access_token)
    localStorage.setItem('userId', authData.user_id)
    localStorage.setItem('username', authData.username)

    onLogin({
      userId: authData.user_id,
      username: authData.username,
      token: authData.access_token
    })
  }

  const handleRecoveryPhraseConfirmed = async () => {
    setShowRecoverySetup(false)

    try {
      // Generate RSA key pair if not already generated
      if (!cryptoService.keyPair || !cryptoService.keyPair.privateKey) {
        console.log('🔑 Generating RSA key pair for new user...')

        // Generate key pair
        await cryptoService.generateKeyPair()

        // Save to IndexedDB (ensureDB() is called internally)
        await cryptoService.savePrivateKey(pendingAuth.user_id)

        // Upload public key to server
        const publicKeyBase64 = await cryptoService.exportPublicKey()
        await updatePublicKey(publicKeyBase64)
        console.log('✅ RSA key pair generated and uploaded')
      }

      // Derive master key from recovery phrase
      const masterKey = await cryptoService.deriveMasterKeyFromPhrase(
        recoveryPhrase
      )

      // Encrypt private key with master key
      const privateKey = cryptoService.keyPair.privateKey
      const encryptedPrivateKey =
        await cryptoService.encryptPrivateKeyWithMasterKey(
          privateKey,
          masterKey
        )

      // Upload to server
      await uploadEncryptedPrivateKey(encryptedPrivateKey)

      console.log('✅ Recovery setup completed successfully')

      // Show TOTP setup
      setShowTOTPSetup(true)
    } catch (err) {
      console.error('Failed to save recovery setup:', err)
      setError('Failed to save recovery setup. Please try again.')
      setShowRecoverySetup(false)
      setPendingAuth(null)
    }
  }

  const handleTOTPCompleted = () => {
    setShowTOTPSetup(false)
    completeLogin(pendingAuth)
  }

  const handleTOTPSkipped = () => {
    setShowTOTPSetup(false)
    completeLogin(pendingAuth)
  }

  const handleTOTPVerified = async () => {
    console.log('✅ 2FA verified successfully')
    setShowTOTPVerify(false)

    // After 2FA, check if we need key recovery
    try {
      const backupResponse = await getEncryptedPrivateKey()
      if (backupResponse.data.has_backup) {
        // User has backup, show recovery input
        setNeedsRecovery(true)
        setShowRecoveryInput(true)
        return
      }
    } catch (err) {
      console.log('No backup found or error checking backup')
    }

    // No recovery needed, complete login
    completeLogin(pendingAuth)
  }

  const handleRecoverySubmit = async masterKey => {
    try {
      // Fetch encrypted private key from server
      const response = await getEncryptedPrivateKey()
      const encryptedPrivateKey = response.data.encrypted_private_key

      // Decrypt private key with master key
      const privateKey = await cryptoService.decryptPrivateKeyWithMasterKey(
        encryptedPrivateKey,
        masterKey
      )

      // Initialize IndexedDB first
      if (!cryptoService.db) {
        console.log('📦 Initializing IndexedDB...')
        await cryptoService.initDB()
      }

      // Store in cryptoService
      cryptoService.keyPair = { privateKey }

      // Save to IndexedDB
      await cryptoService.savePrivateKey(pendingAuth.user_id)

      // Complete login
      setShowRecoveryInput(false)
      completeLogin(pendingAuth)
    } catch (err) {
      console.error('Recovery failed:', err)
      throw err // RecoveryPhraseInput will handle the error display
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

      {/* Setup wizards for registration */}
      {showRecoverySetup && (
        <RecoveryPhraseSetup
          recoveryPhrase={recoveryPhrase}
          onConfirmed={handleRecoveryPhraseConfirmed}
        />
      )}

      {showTOTPSetup && (
        <TOTPSetup
          onCompleted={handleTOTPCompleted}
          onSkip={handleTOTPSkipped}
        />
      )}

      {/* 2FA verification for login */}
      {showTOTPVerify && (
        <TOTPVerify
          onVerified={handleTOTPVerified}
          userId={pendingAuth?.user_id}
        />
      )}

      {/* Recovery input for login on new device */}
      {showRecoveryInput && (
        <RecoveryPhraseInput onPhraseSubmit={handleRecoverySubmit} />
      )}
    </div>
  )
}

export default Login
