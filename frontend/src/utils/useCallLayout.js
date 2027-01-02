import { useCallback, useRef, useState } from 'react'

// The layout of a call is a tree: { id, size } is a person, { dir: 'row' | 'column', items, size } places its
// items beside or below each other. Sizes are shares of the space.
const FACE = 4 / 3
const SCREEN = 16 / 9
const SMALLEST = 80 // Pixels. People beside a shared screen are left out of a minimized call below this
const HOLD_MS = 400

const group = (dir, items, size = 1) => items.length === 1 ? { ...items[0], size } : { dir, items, size }

// { id: { x, y, width, height } } in the units of the area
export const placeTiles = (node, area = { x: 0, y: 0, width: 100, height: 100 }) => {
  if (!node.items) return { [node.id]: area }
  const total = node.items.reduce((sum, item) => sum + item.size, 0)
  let start = 0
  return Object.assign({}, ...node.items.map(item => {
    const share = item.size / total
    const part = node.dir === 'row'
      ? { ...area, x: area.x + area.width * start, width: area.width * share }
      : { ...area, y: area.y + area.height * start, height: area.height * share }
    start += share
    return placeTiles(item, part)
  }))
}

// The rows or columns in which the smallest picture is as big as possible, then the others
const evenLayout = (ids, width, height) => {
  let best
  for (const dir of ['column', 'row']) {
    for (let count = 1; count <= ids.length; count++) {
      const lines = Array.from({ length: count }, (_, i) =>
        ids.slice(Math.ceil(i * ids.length / count), Math.ceil((i + 1) * ids.length / count)))
      const tree = group(dir, lines.map(line =>
        group(dir === 'row' ? 'column' : 'row', line.map(id => ({ id, size: 1 })))))
      const pictures = Object.values(placeTiles(tree, { x: 0, y: 0, width, height }))
        .map(tile => Math.min(tile.width, tile.height * FACE))
      const least = Math.min(...pictures)
      const sum = pictures.reduce((a, b) => a + b)
      // Half a pixel is not better, only rounded differently
      if (!best || least > best.least + 0.5 || (least > best.least - 0.5 && sum > best.sum + 0.5)) {
        best = { tree, least, sum }
      }
    }
  }
  return best.tree
}

// Shared screens get the space they can fill, everyone else what is left of it
export const autoLayout = (ids, screens, { width, height }, minimized) => {
  const others = ids.filter(id => !screens.includes(id))
  if (!screens.length || !others.length) return evenLayout(ids, width, height)
  const beside = width - height * SCREEN > height - width / SCREEN
  const length = beside ? width : height
  const left = length - (beside ? height * SCREEN : width / SCREEN) * screens.length
  if (minimized && left < SMALLEST) return evenLayout(screens, width, height)
  const rest = Math.min(Math.max(left, Math.min(beside ? 180 : 110, length / 3)), length / 2)
  const part = (people, size) =>
    ({ ...evenLayout(people, beside ? size : width, beside ? height : size), size })
  return { dir: beside ? 'row' : 'column', items: [part(screens, length - rest), part(others, rest)], size: 1 }
}

const removeTile = (node, id) => {
  if (!node.items) return node.id === id ? null : node
  const items = node.items.map(item => removeTile(item, id)).filter(Boolean)
  return items.length ? group(node.dir, items, node.size) : null
}

const insertTile = (node, id, target, side) => {
  const dir = side === 'left' || side === 'right' ? 'row' : 'column'
  const first = side === 'left' || side === 'top'
  if (node.id === target) {
    const pair = [{ id, size: 1 }, { ...node, size: 1 }]
    return { dir, items: first ? pair : pair.reverse(), size: node.size }
  }
  if (!node.items) return node
  const at = node.items.findIndex(item => item.id === target)
  if (at < 0 || node.dir !== dir) {
    return { ...node, items: node.items.map(item => insertTile(item, id, target, side)) }
  }
  return {
    ...node,
    items: node.items.flatMap((item, i) =>
      i !== at ? [item] : first ? [{ id, size: item.size }, item] : [item, { id, size: item.size }])
  }
}

const swapTiles = (node, a, b) => node.items
  ? { ...node, items: node.items.map(item => swapTiles(item, a, b)) }
  : { ...node, id: node.id === a ? b : node.id === b ? a : node.id }

// side of the target: 'left', 'right', 'top', 'bottom', or 'middle' to swap the two
export const moveTile = (tree, id, target, side) => {
  if (id === target) return tree
  return side === 'middle' ? swapTiles(tree, id, target) : insertTile(removeTile(tree, id), id, target, side)
}

// Takes out who left, and gives who joined a place at the largest picture. The same tree when nobody did.
export const updateTiles = (tree, ids, { width, height }) => {
  const shown = Object.keys(placeTiles(tree))
  for (const id of shown) if (!ids.includes(id)) tree = tree && removeTile(tree, id)
  for (const id of ids) {
    if (shown.includes(id)) continue
    if (!tree) {
      tree = { id, size: 1 }
      continue
    }
    const [target, tile] = Object.entries(placeTiles(tree, { x: 0, y: 0, width, height }))
      .reduce((a, b) => b[1].width * b[1].height > a[1].width * a[1].height ? b : a)
    tree = insertTile(tree, id, target, tile.width > tile.height * FACE ? 'right' : 'bottom')
  }
  return tree
}

// The tile below a point and the part of it, in percent of the whole call
export const findPlace = (tiles, x, y) => {
  const found = Object.entries(tiles).find(([, tile]) =>
    x >= tile.x && x < tile.x + tile.width && y >= tile.y && y < tile.y + tile.height)
  if (!found) return null
  const [target, tile] = found
  const left = (x - tile.x) / tile.width
  const top = (y - tile.y) / tile.height
  const [side, distance] = Object.entries({ left, right: 1 - left, top, bottom: 1 - top })
    .reduce((a, b) => b[1] < a[1] ? b : a)
  return { target, side: distance < 0.25 ? side : 'middle' }
}

const toStyle = ({ x, y, width, height }) => ({
  left: `${x}%`,
  top: `${y}%`,
  width: `calc(${width}% - var(--tile-gap))`,
  height: `calc(${height}% - var(--tile-gap))`
})

// Places the people of a call by the shape of its window, or where they are dragged to once arranged by hand
export function useCallLayout (ids, screens, { minimized, movable }) {
  const [box, setBox] = useState({ width: 1600, height: 900 })
  const [arranged, setArranged] = useState(null)
  // { id, x, y, origin, place } while someone is dragged
  const [moving, setMoving] = useState(null)
  const press = useRef(null)

  let tree = arranged && updateTiles(arranged, ids, box)
  if (tree !== arranged) setArranged(tree)
  tree ||= autoLayout(ids, screens, box, minimized)
  const tiles = placeTiles(tree)
  const canMove = Boolean(arranged) && movable

  const gridRef = useCallback(grid => {
    const measure = () => {
      const [width, height] = [grid.clientWidth || 1, grid.clientHeight || 1]
      setBox(box => box.width === width && box.height === height ? box : { width, height })
    }
    measure()
    // The one of its own window, because the browser pauses that of a hidden tab
    const observer = new grid.ownerDocument.defaultView.ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [])

  const stop = () => {
    clearTimeout(press.current?.timer)
    press.current = null
    setMoving(null)
  }

  const placeAt = event => {
    const grid = event.currentTarget
    const edge = grid.getBoundingClientRect()
    const place = findPlace(
      tiles,
      (event.clientX - edge.left - grid.clientLeft) / box.width * 100,
      (event.clientY - edge.top - grid.clientTop) / box.height * 100
    )
    return place?.target === press.current.id ? null : place
  }

  // Undefined when they, or the one they are dragged to, just left
  const moved = (id, place) =>
    place && tiles[id] && tiles[place.target] && moveTile(tree, id, place.target, place.side)

  const handlers = {
    onPointerDown: event => {
      // A second finger zooms
      if (press.current) return stop()
      const tile = event.target.closest('[data-tile]')
      if (!canMove || !tile || event.button || event.target.closest('button')) return
      // Dragging moves around in a zoomed screen, so its name moves the tile
      if (tile.classList.contains('zoomed') && !event.target.closest('.video-label')) return
      const { clientX: x, clientY: y, pointerId, pointerType } = event
      tile.setPointerCapture(pointerId)
      const edge = tile.getBoundingClientRect()
      press.current = { id: tile.dataset.tile, pointerId, x, y, origin: `${x - edge.left}px ${y - edge.top}px` }
      if (pointerType === 'mouse') return
      press.current.timer = setTimeout(() => {
        press.current.held = true
        setMoving({ id: tile.dataset.tile, x: 0, y: 0, origin: press.current.origin, place: null })
      }, HOLD_MS)
    },
    onPointerMove: event => {
      const start = press.current
      if (!start || event.pointerId !== start.pointerId) return
      const x = event.clientX - start.x
      const y = event.clientY - start.y
      if (!start.held) {
        if (Math.hypot(x, y) < 8) return
        if (start.timer) return stop() // Moved before it was held
        start.held = true
      }
      setMoving({ id: start.id, x, y, origin: start.origin, place: placeAt(event) })
    },
    onPointerUp: event => {
      const start = press.current
      if (event.pointerId !== start?.pointerId) return
      const layout = start.held && moved(start.id, placeAt(event))
      if (layout) setArranged(layout)
      stop()
    },
    onPointerCancel: stop,
    // Dragging from the left edge would open the list of chats
    onTouchStart: event => canMove && event.stopPropagation(),
    onTouchMove: event => canMove && event.stopPropagation(),
    onTouchEnd: event => canMove && event.stopPropagation(),
    onContextMenu: event => press.current && event.preventDefault()
  }

  const next = moving && moved(moving.id, moving.place)

  return {
    gridRef,
    handlers,
    canMove,
    arranged: Boolean(arranged),
    arrange: () => setArranged(autoLayout(ids, screens, box)),
    reset: () => setArranged(null),
    tile: id => ({
      'data-tile': id,
      style: !tiles[id]
        ? { display: 'none' }
        : moving?.id === id
          // Smaller, to see what is below
          ? {
              ...toStyle(tiles[id]),
              transform: `translate(${moving.x}px, ${moving.y}px) scale(0.5)`,
              transformOrigin: moving.origin,
              opacity: 0.8,
              zIndex: 5
            }
          : toStyle(tiles[id])
    }),
    // Where the dragged person lands
    landing: next && toStyle(placeTiles(next)[moving.id])
  }
}
