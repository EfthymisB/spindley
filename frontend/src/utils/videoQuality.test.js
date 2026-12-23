import { describe, expect, it } from 'vitest'
import { AUTO_SCREEN_START, AUTO_SCREEN_STEPS, SCREEN_QUALITY_PRESETS, nextAutoScreen } from './videoQuality'

const last = AUTO_SCREEN_STEPS.length - 1
const run = (state, bandwidth, cpuLimited, times = 10) => {
  for (let i = 0; i < times; i++) state = nextAutoScreen(state, bandwidth, cpuLimited)
  return state
}

describe('automatic screen share quality', () => {
  it('climbs one step at a time on a fast connection and stops at the top', () => {
    expect(nextAutoScreen(AUTO_SCREEN_START, 50e6, false).step).toBe(AUTO_SCREEN_START.step + 1)
    expect(run(AUTO_SCREEN_START, 50e6, false).step).toBe(last)
  })

  it('drops to the lowest step on a slow connection and comes back when it recovers', () => {
    const slow = run(AUTO_SCREEN_START, 200000, false)
    expect(slow.step).toBe(0)
    expect(run(slow, 50e6, false).step).toBe(last)
  })

  it('settles instead of switching back and forth', () => {
    for (let bandwidth = 1e5; bandwidth < 12e6; bandwidth += 1e5) {
      const settled = run(AUTO_SCREEN_START, bandwidth, false)
      expect(nextAutoScreen(settled, bandwidth, false)).toEqual(settled)
    }
  })

  it('does not climb back after the computer could not keep up', () => {
    const limited = nextAutoScreen({ step: 2, ceiling: last }, 50e6, true)
    expect(run(limited, 50e6, false).step).toBe(1)
  })

  it('stays put when the browser does not report the bandwidth', () => {
    expect(nextAutoScreen(AUTO_SCREEN_START, undefined, false)).toEqual(AUTO_SCREEN_START)
  })

  it('needs no step above twice the one before, which the browser would never report', () => {
    const rates = AUTO_SCREEN_STEPS.map(key => SCREEN_QUALITY_PRESETS[key].maxBitrate)
    rates.slice(1).forEach((rate, i) => expect(rate).toBeLessThanOrEqual(rates[i] * 2))
  })
})
