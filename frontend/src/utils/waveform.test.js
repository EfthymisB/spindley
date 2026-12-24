import { describe, expect, it } from 'vitest'
import { toBars } from './waveform'

const sound = (...parts) => Float32Array.from(parts.flatMap(volume => Array(100).fill(volume)))

describe('waveform of a voice memo', () => {
  it('shows silence flat and compares the rest to the loudest part', () => {
    const [silence, half, loud] = toBars(sound(0, -0.2, 0.4), 3)
    expect(silence).toBe(0)
    expect(half).toBeCloseTo(0.5)
    expect(loud).toBe(1)
  })
  it('keeps background noise low in a memo without speech', () => {
    expect(Math.max(...toBars(sound(0.002, 0.003), 2))).toBeLessThan(0.2)
  })
  it('copes with fewer samples than bars', () => {
    const bars = toBars(Float32Array.of(0.5), 4)
    expect(bars).toHaveLength(4)
    expect(bars.every(Number.isFinite)).toBe(true)
  })
})
