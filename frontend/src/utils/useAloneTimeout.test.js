import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALONE_MS, ANSWER_SECONDS, useAloneTimeout } from './useAloneTimeout'

describe('useAloneTimeout', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const wait = ms => act(() => vi.advanceTimersByTime(ms))

  it('asks after two minutes alone and ends the call without an answer', () => {
    const onEnd = vi.fn()
    const { result } = renderHook(() => useAloneTimeout(true, onEnd))
    wait(ALONE_MS - 1)
    expect(result.current.secondsLeft).toBe(null)
    wait(1)
    expect(result.current.secondsLeft).toBe(ANSWER_SECONDS)
    for (let i = 0; i < 10; i++) wait(1000)
    expect(result.current.secondsLeft).toBe(ANSWER_SECONDS - 10)
    expect(onEnd).not.toHaveBeenCalled()
    for (let i = 0; i < ANSWER_SECONDS - 10; i++) wait(1000)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('starts again when the person stays', () => {
    const onEnd = vi.fn()
    const { result } = renderHook(() => useAloneTimeout(true, onEnd))
    wait(ALONE_MS)
    act(() => result.current.stay())
    expect(result.current.secondsLeft).toBe(null)
    wait(ALONE_MS - 1)
    expect(result.current.secondsLeft).toBe(null)
    wait(1)
    expect(result.current.secondsLeft).toBe(ANSWER_SECONDS)
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('stops asking when someone joins', () => {
    const onEnd = vi.fn()
    const { result, rerender } = renderHook(({ alone }) => useAloneTimeout(alone, onEnd), { initialProps: { alone: true } })
    wait(ALONE_MS + 5000)
    rerender({ alone: false })
    expect(result.current.secondsLeft).toBe(null)
    wait(ALONE_MS * 2)
    expect(onEnd).not.toHaveBeenCalled()
  })
})
