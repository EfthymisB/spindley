import RecoveryPhraseSetup from './RecoveryPhraseSetup'
import { getCurrentUser, getUserPublicKey, uploadEncryptedPrivateKey } from '../services/api'
import React, { useState } from 'react'
import { Download, Upload, AlertTriangle, CheckCircle, X } from 'lucide-react'
import cryptoService from '../services/crypto'
import './KeyBackup.css'

function KeyBackup ({ userId, onClose }) {
  const [tab, setTab] = useState('export')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [backupData, setBackupData] = useState(null)
  const [importData, setImportData] = useState('')
  const [importPassword, setImportPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState(null)

  const [phrase, setPhrase] = useState('')
  const [verified, setVerified] = useState(false)

  const replacePhrase = async event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setLoading(true)
    setMessage(null)
    try {
      const { data } = await getCurrentUser()
      if (data.id !== userId || cryptoService.accountId !== userId) throw new Error()
      const privateKey = cryptoService.keyPair.privateKey
      const ownKey = await getUserPublicKey(userId)
      const publicKey = await cryptoService.importPublicKey(ownKey.data.public_key)
      const pub = await crypto.subtle.exportKey('jwk', publicKey)
      const priv = await cryptoService.exportPrivateKey(privateKey)
      if (pub.n !== priv.n || pub.e !== priv.e) throw new Error()
      const master = await cryptoService.deriveMasterKeyFromPhrase(phrase)
      const backup = await cryptoService.encryptPrivateKeyWithMasterKey(privateKey, master)
      await uploadEncryptedPrivateKey(backup, form.get('password'), form.get('otp'))
      setPhrase('')
      setVerified(false)
      setMessage({ type: 'success', text: 'Recovery phrase updated. Keep the new phrase safe.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.response?.data?.detail ||
        'Could not update the recovery phrase. Check your account and device keys.' })
    } finally {
      setLoading(false)
    }
  }

  const handleExport = async () => {
    if (!password || password.length < 8) {
      setMessage({
        type: 'error',
        text: 'Password must be at least 8 characters'
      })
      return
    }

    if (password !== confirmPassword) {
      setMessage({ type: 'error', text: 'Passwords do not match' })
      return
    }

    try {
      setLoading(true)
      const backup = await cryptoService.exportKeysBackup(password)
      setBackupData(backup)
      setMessage({ type: 'success', text: 'Backup created successfully!' })
    } catch (error) {
      console.error('Export failed:', error)
      setMessage({ type: 'error', text: 'Failed to create backup' })
    } finally {
      setLoading(false)
    }
  }

  const handleDownload = () => {
    const blob = new Blob([backupData], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `chatapp-keys-backup-${Date.now()}.txt`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setMessage({ type: 'success', text: 'Backup file downloaded!' })
  }

  const handleImport = async () => {
    if (!importData || !importPassword) {
      setMessage({
        type: 'error',
        text: 'Please provide backup data and password'
      })
      return
    }

    try {
      setLoading(true)
      const result = await cryptoService.importKeysBackup(
        importData.trim(),
        importPassword,
        userId
      )
      setMessage({
        type: 'success',
        text: `Keys restored! ${result.roomCount} room keys imported.`
      })
      setTimeout(() => {
        window.location.reload() // Refresh to load new keys
      }, 2000)
    } catch (error) {
      console.error('Import failed:', error)
      setMessage({
        type: 'error',
        text: error.message || 'Failed to import keys'
      })
    } finally {
      setLoading(false)
    }
  }

  if (phrase && !verified) {
    return <RecoveryPhraseSetup recoveryPhrase={phrase}
      onConfirmed={() => setVerified(true)} onCancel={() => setPhrase('')} />
  }

  return (
    <div className='modal-overlay-key-backup' onClick={onClose}>
      <div
        className='modal-content key-backup-modal'
        onClick={e => e.stopPropagation()}
      >
        <div className='modal-header'>
          <div className='title'>🔐 Encryption Key Backup</div>
          <button className='modal-close' onClick={onClose}>
            <X size={24} />
          </button>
        </div>

        <div className='key-backup-tabs'>
          <button
            className={tab === 'export' ? 'active' : ''}
            onClick={() => setTab('export')}
          >
            <Download size={18} /> Export Keys
          </button>
          <button
            className={tab === 'import' ? 'active' : ''}
            onClick={() => setTab('import')}
          >
            <Upload size={18} /> Import Keys
          </button>
          <button className={tab === 'phrase' ? 'active' : ''}
            onClick={() => { setTab('phrase'); setMessage(null) }}>
            Recovery phrase
          </button>
        </div>

        <div className='key-backup-content'>
          {tab === 'phrase' && (
            <div className='export-section'>
              <p>This replaces the phrase for the server backup. Anyone with an older copy
                and its phrase can still recover the same private key.</p>
              {!verified ? (
                <button className='btn-primary' onClick={() => {
                  setMessage(null)
                  setPhrase(cryptoService.generateRecoveryPhrase())
                }}>Generate new phrase</button>
              ) : (
                <form className='form-container' onSubmit={replacePhrase}>
                  <label className='form-group'>Account password
                    <input name='password' type='password' autoComplete='current-password' required />
                  </label>
                  <label className='form-group'>Fresh authenticator code if enabled
                    <input name='otp' inputMode='numeric' autoComplete='one-time-code' maxLength={6} />
                  </label>
                  <button className='btn-primary' disabled={loading}>Replace recovery phrase</button>
                </form>
              )}
            </div>
          )}
          {tab === 'export' && (
            <div className='export-section'>
              <div className='warning-box'>
                <AlertTriangle size={20} />
                <div>
                  <strong>Important:</strong> Store this backup securely! If you
                  lose your device or clear browser data, you'll need this
                  backup to decrypt old messages.
                </div>
              </div>

              {!backupData ? (
                <div className='form-container'>
                  <div className='form-group'>
                    <label>Backup Password</label>
                    <input
                      type='password'
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder='Enter a strong password'
                      disabled={loading}
                    />
                    <small>
                      Minimum 8 characters. You'll need this to restore the
                      backup.
                    </small>
                  </div>

                  <div className='form-group'>
                    <label>Confirm Password</label>
                    <input
                      type='password'
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      placeholder='Confirm password'
                      disabled={loading}
                    />
                  </div>

                  <button
                    className='btn-primary'
                    onClick={handleExport}
                    disabled={loading || !password || !confirmPassword}
                  >
                    {loading ? 'Creating Backup...' : 'Create Backup'}
                  </button>
                </div>
              ) : (
                <div className='backup-ready'>
                  <CheckCircle size={48} color='#4caf50' />
                  <h3>Backup Ready!</h3>
                  <p>Your encryption keys have been exported.</p>
                  <button className='btn-primary' onClick={handleDownload}>
                    <Download size={18} /> Download Backup File
                  </button>
                  <button
                    className='btn-secondary'
                    onClick={() => {
                      setBackupData(null)
                      setPassword('')
                      setConfirmPassword('')
                    }}
                  >
                    Create Another Backup
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'import' && (
            <div className='import-section'>
              <div className='warning-box'>
                <AlertTriangle size={20} />
                <div>
                  <strong>Warning:</strong> Importing keys will replace your
                  current keys. Make sure you have the correct backup file.
                </div>
              </div>

              <div className='form-container'>
                <div className='form-group'>
                  <label>Backup Data</label>
                  <textarea
                    value={importData}
                    onChange={e => setImportData(e.target.value)}
                    placeholder='Paste your backup data here...'
                    rows={8}
                    disabled={loading}
                  />
                </div>

                <div className='form-group'>
                  <label>Backup Password</label>
                  <input
                    type='password'
                    value={importPassword}
                    onChange={e => setImportPassword(e.target.value)}
                    placeholder='Enter backup password'
                    disabled={loading}
                  />
                </div>

                <button
                  className='btn-primary'
                  onClick={handleImport}
                  disabled={loading || !importData || !importPassword}
                >
                  {loading ? 'Importing...' : 'Import Keys'}
                </button>
              </div>
            </div>
          )}

          {message && (
            <div className={`message-box ${message.type}`}>
              {message.type === 'success' ? (
                <CheckCircle size={20} />
              ) : (
                <AlertTriangle size={20} />
              )}
              {message.text}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default KeyBackup
