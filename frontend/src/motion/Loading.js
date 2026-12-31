import { useEffect, useState } from 'react'
import intro from './intro.svg?inline'
import spinner from './spinner.svg?inline'
import './Loading.css'

export function SpindleySpinner ({ size = 24, label = '' }) {
  return <img src={spinner} width={size} height={size} alt={label} className='spindley-spinner' />
}

export function LaunchIntro ({ ready }) {
  const [finished, setFinished] = useState(false)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setFinished(true)
      return
    }
    const timer = setTimeout(() => setFinished(true), 1480)
    return () => clearTimeout(timer)
  }, [])
  if (gone) return null
  return (
    <div className={'spindley-intro' + (ready && finished ? ' leaving' : '')}
      role='status' aria-label='Loading Spindley'
      onClick={() => ready && setGone(true)}
      onTransitionEnd={event => {
        if (event.target === event.currentTarget && ready && finished) setGone(true)
      }}>
      <img src={intro} alt='' />
      {finished && !ready && <SpindleySpinner size={32} />}
    </div>
  )
}
