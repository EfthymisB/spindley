import { describe, expect, it } from 'vitest'
import { autoLayout, findPlace, moveTile, placeTiles, updateTiles } from './useCallLayout'

const place = (tree, width = 100, height = 100) =>
  Object.fromEntries(Object.entries(placeTiles(tree, { x: 0, y: 0, width, height }))
    .map(([id, tile]) => [id, [tile.x, tile.y, tile.width, tile.height].map(Math.round)]))
const auto = (ids, screens, width, height, minimized) =>
  place(autoLayout(ids, screens, { width, height }, minimized), width, height)

describe('layout of a call', () => {
  it('fits the shape of the window', () => {
    expect(auto(['a', 'b'], [], 400, 900)).toEqual({ a: [0, 0, 400, 450], b: [0, 450, 400, 450] })
    expect(auto(['a', 'b'], [], 1600, 900)).toEqual({ a: [0, 0, 800, 900], b: [800, 0, 800, 900] })
    expect(auto(['a', 'b', 'c', 'd'], [], 1600, 900).d).toEqual([800, 450, 800, 450])
    expect(auto(['a', 'b', 'c', 'd'], [], 300, 1200).d).toEqual([0, 900, 300, 300])
  })

  it('gives a shared screen the space it can fill', () => {
    expect(auto(['a', 'b'], ['b'], 1600, 1100)).toEqual({ b: [0, 0, 1600, 900], a: [0, 900, 1600, 200] })
    expect(auto(['a', 'b'], ['b'], 1900, 900)).toEqual({ b: [0, 0, 1600, 900], a: [1600, 0, 300, 900] })
    expect(auto(['a', 'b'], ['b'], 400, 230, true)).toEqual({ b: [0, 0, 400, 230] })
  })

  it('moves people beside, below and in place of each other', () => {
    const row = autoLayout(['a', 'b'], [], { width: 1600, height: 900 })
    const below = moveTile(row, 'a', 'b', 'bottom')
    expect(place(below)).toEqual({ b: [0, 0, 100, 50], a: [0, 50, 100, 50] })
    expect(place(moveTile(row, 'a', 'b', 'middle'))).toEqual({ b: [0, 0, 50, 100], a: [50, 0, 50, 100] })
    const three = updateTiles(below, ['a', 'b', 'c'], { width: 900, height: 900 })
    expect(Object.keys(place(three)).sort()).toEqual(['a', 'b', 'c'])
    expect(place(moveTile(three, 'c', 'a', 'left')).c).toEqual([0, 50, 50, 50])
  })

  it('fills the place of who left, and keeps the layout otherwise', () => {
    const tree = autoLayout(['a', 'b', 'c'], [], { width: 1600, height: 900 })
    expect(updateTiles(tree, ['c', 'b', 'a'], { width: 1600, height: 900 })).toBe(tree)
    expect(place(updateTiles(tree, ['b'], { width: 1600, height: 900 }))).toEqual({ b: [0, 0, 100, 100] })
    expect(place(updateTiles(tree, ['d'], { width: 1600, height: 900 }))).toEqual({ d: [0, 0, 100, 100] })
  })

  it('finds the tile and its side below the pointer', () => {
    const tiles = placeTiles(autoLayout(['a', 'b'], [], { width: 1600, height: 900 }))
    expect(findPlace(tiles, 55, 50)).toEqual({ target: 'b', side: 'left' })
    expect(findPlace(tiles, 75, 95)).toEqual({ target: 'b', side: 'bottom' })
    expect(findPlace(tiles, 25, 50)).toEqual({ target: 'a', side: 'middle' })
    expect(findPlace(tiles, 101, 50)).toBe(null)
  })
})
