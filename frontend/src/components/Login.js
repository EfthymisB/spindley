import React, { useState, useEffect } from 'react'
import {
  login,
  getMediaTypes,
  register,
  getEncryptedPrivateKey,
  uploadEncryptedPrivateKey,
  updatePublicKey
} from '../services/api'
import cryptoService from '../services/crypto'
import RecoveryPhraseSetup from './RecoveryPhraseSetup'
import TOTPSetup from './TOTPSetup'
import TOTPVerify from './TOTPVerify'
import RecoveryPhraseInput from './RecoveryPhraseInput'
import './Login.css'

function Login ({ onLogin }) {
  const [registrationOpen, setRegistrationOpen] = useState(false)
  useEffect(() => {
    getMediaTypes().then(({ data }) => setRegistrationOpen(data.registration_open)).catch(() => {})
  }, [])
  const [isRegister, setIsRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [invitation, setInvitation] = useState('')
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

  // 2FA verification state
  const [showTOTPVerify, setShowTOTPVerify] = useState(false)

  const handleSubmit = async e => {
    e.preventDefault()
    setError('')

    try {
      let response
      if (isRegister) {
        response = await register(username, email, password, invitation)
        setPassword('')
        setInvitation('')
        cryptoService.keyPair = null

        // Store auth data temporarily
        const authData = {
          user_id: response.data.user_id,
          username: response.data.username
        }
        setPendingAuth(authData)


        // Start setup wizard flow
        // 1. Generate recovery phrase
        const phrase = cryptoService.generateRecoveryPhrase()
        setRecoveryPhrase(phrase)
        setShowRecoverySetup(true)
      } else {
        // Login flow
        response = await login(username, password)
        setPassword('')

        const authData = {
          user_id: response.data.user_id,
          username: response.data.username
        }


        // Initialize IndexedDB to check for existing keys
        if (!cryptoService.db) {
          await cryptoService.initDB()
        }

        if (response.data.requires_totp) {
          setPendingAuth(authData)
          setShowTOTPVerify(true)
          return
        }
        await finishSignIn(authData)
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Authentication failed')
    }
  }

  const finishSignIn = async authData => {
    const localKey = await cryptoService.loadPrivateKey(authData.user_id)
    if (!localKey) {
      const backup = await getEncryptedPrivateKey()
      if (!backup.data.has_backup && backup.data.has_public_key) {
        setError('No recovery backup found. Restore your key from your original device.')
        return
      }
      if (!backup.data.has_backup) {
        // Resume an interrupted first-time setup only when no key exists.
        setPendingAuth(authData)
        setRecoveryPhrase(cryptoService.generateRecoveryPhrase())
        setShowRecoverySetup(true)
        return
      }
      setPendingAuth(authData)
      setShowRecoveryInput(true)
      return
    }
    completeLogin(authData)
  }

  const completeLogin = authData => {
    onLogin({
      userId: authData.user_id,
      username: authData.username,
      isVerified: false
    })
  }

  const handleRecoveryPhraseConfirmed = async () => {
    setShowRecoverySetup(false)

    try {
      // Generate RSA key pair if not already generated
      if (!cryptoService.keyPair || !cryptoService.keyPair.privateKey) {
        console.log('🔑 Generating RSA key pair for new user...')

        try {
          // Generate key pair
          await cryptoService.generateKeyPair()
          console.log('✅ Key pair generated')
        } catch (err) {
          console.error('❌ Key generation failed:', err)
          throw new Error('Key generation failed: ' + err.message)
        }

        try {
          // Save to IndexedDB (ensureDB() is called internally)
          await cryptoService.savePrivateKey(pendingAuth.user_id)
          console.log('✅ Private key saved to IndexedDB')
        } catch (err) {
          console.error('❌ IndexedDB save failed:', err)
          throw new Error('Failed to save keys. Is private browsing enabled? ' + err.message)
        }

        try {
          // Upload public key to server
          const publicKeyBase64 = await cryptoService.exportPublicKey()
          await updatePublicKey(publicKeyBase64)
          console.log('✅ Public key uploaded to server')
        } catch (err) {
          console.error('❌ Public key upload failed:', err)
          throw new Error('Failed to upload public key: ' + err.message)
        }
      }

      try {
        // Encrypt private key with master key
        const privateKey = cryptoService.keyPair.privateKey
        const masterKey = await cryptoService.deriveMasterKeyFromPhrase(
          recoveryPhrase
        )
        const encryptedPrivateKey =
          await cryptoService.encryptPrivateKeyWithMasterKey(
            privateKey,
            masterKey
          )
        console.log('✅ Private key encrypted with master key')

        // Upload to server
        await uploadEncryptedPrivateKey(encryptedPrivateKey)
        setRecoveryPhrase('')
        console.log('✅ Encrypted private key uploaded to server')
      } catch (err) {
        console.error('❌ Encryption or upload failed:', err)
        throw new Error('Failed to encrypt/upload private key: ' + err.message)
      }

      console.log('✅ Recovery setup completed successfully')

      // Show TOTP setup
      setShowTOTPSetup(true)
    } catch (err) {
      console.error('Failed to save recovery setup:', err)
      setError(err.message || 'Failed to save recovery setup. Please try again.')
      setShowRecoverySetup(false)
      setPendingAuth(null)
    }
  }

  const handleTOTPCompleted = auth => {
    setShowTOTPSetup(false)
    completeLogin(auth)
  }

  const handleTOTPSkipped = () => {
    setShowTOTPSetup(false)
    completeLogin(pendingAuth)
  }

  const handleTOTPVerified = async auth => {
    setPendingAuth(auth)
    await finishSignIn(auth)
    setShowTOTPVerify(false)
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
          {isRegister && (
            <input
              placeholder='Invitation code'
              value={invitation}
              onChange={e => setInvitation(e.target.value)}
              autoComplete='off'
              required
            />
          )}
          <input
            type='password'
            placeholder={isRegister ? 'Password (12+ characters)' : 'Password'}
            minLength={isRegister ? 12 : undefined}
            value={password}
            onChange={e => setPassword(e.target.value)}
            required
          />
          {error && <div className='error'>{error}</div>}
          <button type='submit'>{isRegister ? 'Register' : 'Login'}</button>
        </form>
        {registrationOpen && <p>
          {isRegister ? 'Already have an account?' : "Don't have an account?"}
          <button
            onClick={() => setIsRegister(!isRegister)}
            className='link-button'
          >
            {isRegister ? 'Login' : 'Register'}
          </button>
        </p>}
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
          onCancel={() => setShowTOTPVerify(false)}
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
