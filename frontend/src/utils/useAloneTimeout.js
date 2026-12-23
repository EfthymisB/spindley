import { useEffect, useState } from 'react'

export const ALONE_MS = 2 * 60 * 1000
export const ANSWER_SECONDS = 60

// Asks someone left alone in a call whether to stay, and ends the call if they do not answer
export function useAloneTimeout (alone, onEnd) {
  const [secondsLeft, setSecondsLeft] = useState(null)
  const [stays, setStays] = useState(0)

  useEffect(() => {
    setSecondsLeft(null)
    if (!alone) return
    const timer = setTimeout(() => setSecondsLeft(ANSWER_SECONDS), ALONE_MS)
    return () => clearTimeout(timer)
  }, [alone, stays])

  useEffect(() => {
    if (secondsLeft === null) return
    if (secondsLeft === 0) return onEnd()
    const timer = setTimeout(() => setSecondsLeft(secondsLeft - 1), 1000)
    return () => clearTimeout(timer)
  }, [secondsLeft])

  return { secondsLeft, stay: () => setStays(count => count + 1) }
}
