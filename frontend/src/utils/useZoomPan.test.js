import { describe, expect, it } from 'vitest'
import { MAX_ZOOM, clampView, zoomAt } from './useZoomPan'

const START = { scale: 1, x: 0, y: 0 }

describe('zoom and pan', () => {
  it('keeps the point under the pointer in place', () => {
    // 100 px right of the centre of a 400 x 300 box
    const view = zoomAt(START, 2, 100, 0, 400, 300)
    expect(view).toEqual({ scale: 2, x: -100, y: 0 })
    // That spot of the picture is still 100 px right of the centre
    expect(view.x + 50 * view.scale).toBe(0)
  })

  it('stays between 1x and 5x', () => {
    expect(zoomAt(START, 0.5, 0, 0, 400, 300).scale).toBe(1)
    expect(zoomAt({ scale: 4, x: 0, y: 0 }, 3, 0, 0, 400, 300).scale).toBe(MAX_ZOOM)
  })

  it('cannot move the picture off its box', () => {
    expect(clampView({ scale: 1, x: 50, y: -50 }, 400, 300)).toEqual(START)
    expect(clampView({ scale: 2, x: 999, y: -999 }, 400, 300)).toEqual({ scale: 2, x: 200, y: -150 })
  })

  it('zooming out back to 1x centres the picture', () => {
    expect(zoomAt({ scale: 3, x: 300, y: 200 }, 1 / 3, -150, 100, 400, 300)).toEqual(START)
  })
})
