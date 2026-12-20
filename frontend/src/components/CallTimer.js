import { useEffect, useState } from 'react'

// How long a call has been going, counting up from a Date.now() value
export default function CallTimer ({ since }) {
  const [, tick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(timer)
  }, [])

  const total = Math.max(0, Math.floor((Date.now() - since) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const two = n => String(n).padStart(2, '0')
  return (
    <span className='call-timer'>
      {hours ? `${hours}:${two(minutes)}` : minutes}:{two(total % 60)}
    </span>
  )
}
