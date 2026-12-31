import { useEffect, useState } from 'react'
import { App } from '@capacitor/app'
import { Download, X } from 'lucide-react'
import { android } from '../utils/notifications'
import './AppUpdate.css'

// The server offers the app that was last built for it. A debug build has version 1 and cannot be updated.
export async function newerVersion () {
  const { build } = await App.getInfo()
  if (Number(build) <= 1) return false
  const response = await fetch('/android/spindley.json', { cache: 'no-store' })
  return response.ok && (await response.json()).version > Number(build)
}

function AppUpdate () {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!android) return
    const check = () => newerVersion().then(newer => newer && setReady(true)).catch(err => console.debug('No update check:', err.message))
    check()
    const listener = App.addListener('resume', check)
    return () => { listener.then(handle => handle.remove()) }
  }, [])

  if (!ready) return null
  return (
    <div className='app-update' role='status'>
      <span>A new version of Spindley is ready.</span>
      {/* MainActivity hands the download to the browser, which installs it */}
      <a href='/android/spindley.apk'><Download size={16} /> Download</a>
      <button onClick={() => setReady(false)} title='Later' aria-label='Later'><X size={18} /></button>
    </div>
  )
}

export default AppUpdate
