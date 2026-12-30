import './polyfills'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { Capacitor } from '@capacitor/core'
import { App as NativeApp } from '@capacitor/app'
import './android.css'

if (Capacitor.getPlatform() === 'android') {
  document.documentElement.classList.add('android')
  NativeApp.addListener('backButton', () => {
    const close = document.querySelector('.confirm-modal-close, .lightbox-close, .image-viewer [aria-label="Close preview"], .totp-verify-cancel')
    if (close) return close.click()
    if (document.querySelector('.emoji-picker-popup, .gif-picker-popup')) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      return
    }
    const dialog = Array.from(document.querySelectorAll('dialog[open]')).at(-1)
    if (dialog) {
      if (dialog.requestClose) dialog.requestClose()
      else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
      return
    }
    if (window.dispatchEvent(new Event('spindley-back', { cancelable: true }))) {
      NativeApp.minimizeApp()
    }
  })
}

createRoot(document.getElementById('root')).render(<App />)
