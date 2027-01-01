import { useEffect, useState } from 'react'
import { App } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'
import { Download, X } from 'lucide-react'
import { android } from '../utils/notifications'
import './AppUpdate.css'

const updater = registerPlugin('AppUpdate')

// The server offers the app that was last built for it. A debug build has version 1 and cannot be updated.
export async function newerVersion () {
  const { build } = await App.getInfo()
  if (Number(build) <= 1) return false
  const response = await fetch('/android/spindley.json', { cache: 'no-store' })
  return response.ok && (await response.json()).version > Number(build)
}

function AppUpdate () {
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(null) // Percent of the download
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!android) return
    const check = () => newerVersion().then(newer => newer && setReady(true)).catch(err => console.debug('No update check:', err.message))
    check()
    const listener = App.addListener('resume', check)
    return () => { listener.then(handle => handle.remove()) }
  }, [])

  const update = async () => {
    setProgress(0)
    const listener = await updater.addListener('progress', ({ percent }) => setProgress(percent))
    try {
      await updater.install() // Ends the app when it works
    } catch (err) {
      setFailed(err.code !== 'cancelled')
    }
    listener.remove()
    setProgress(null)
  }

  if (!ready) return null
  return (
    <div className='app-update' role='status'>
      {progress !== null ? (
        <span>{progress < 100 ? `Downloading the new version: ${progress}%` : 'Installing. Spindley closes, then you can open it again.'}</span>
      ) : (
        <>
          <span>{failed ? 'The update did not work.' : 'A new version of Spindley is ready.'}</span>
          {failed
            // MainActivity hands the download to the browser, which installs it
            ? <a href='/android/spindley.apk'><Download size={16} /> Download</a>
            : <button onClick={update}><Download size={16} /> Update</button>}
          <button onClick={() => setReady(false)} title='Later' aria-label='Later'><X size={18} /></button>
        </>
      )}
    </div>
  )
}

export default AppUpdate
