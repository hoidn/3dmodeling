import { gridIndices } from './simplify.js'

const gridSize = 25
const returnWidth = 0.24
const returnLength = 0.85
const courseHeight = 2
const openingColumn = 1
const lintelRow = 2

export const fixtures = [
  {
    id: 'centered',
    wallWidth: 6,
    wallZ: 3,
    wallProbeX: 4,
    doorCenter: 3,
    doorWidth: 0.9,
    doorHeight: 2.25,
    wallHeight: 3.2,
    wallThickness: 0.24,
    seed: 63,
    reference: { jambX: [2.55, 3.45], spanMeters: 2, toleranceMeters: 0.02 },
  },
  {
    id: 'offset',
    wallWidth: 7.4,
    wallZ: 3.65,
    wallProbeX: 1.05,
    doorCenter: 2.45,
    doorWidth: 1.14,
    doorHeight: 2.35,
    wallHeight: 3.35,
    wallThickness: 0.3,
    seed: 84,
    reference: { jambX: [1.88, 3.02], spanMeters: 2, toleranceMeters: 0.02 },
  },
]

function seededRelief(state) {
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state / 2 ** 32 - 0.5) * 0.012
  }
}

function faceGrid(name, low, high, axis, direction, relief) {
  const positions = new Float32Array(gridSize * gridSize * 3)
  let u = (axis + 1) % 3
  let v = (axis + 2) % 3
  if (direction < 0) [u, v] = [v, u]
  const plane = direction < 0 ? low[axis] : high[axis]
  const last = gridSize - 1

  for (let row = 0; row < gridSize; row++) {
    for (let column = 0; column < gridSize; column++) {
      const offset = (row * gridSize + column) * 3
      positions[offset + u] = low[u] + (high[u] - low[u]) * column / last
      positions[offset + v] = low[v] + (high[v] - low[v]) * row / last
      const interior = column > 0 && column < last && row > 0 && row < last
      positions[offset + axis] = plane + (relief && interior ? relief() : 0)
    }
  }

  return { name, columns: gridSize, rows: gridSize, positions, indices: gridIndices(gridSize, gridSize) }
}

function* exposedFaces(cuts, partAt) {
  for (let x = 0; x < cuts[0].length - 1; x++) {
    for (let y = 0; y < cuts[1].length - 1; y++) {
      for (let z = 0; z < cuts[2].length - 1; z++) {
        const cell = [x, y, z]
        const part = partAt(...cell)
        if (!part) continue
        const low = cuts.map((values, axis) => values[cell[axis]])
        const high = cuts.map((values, axis) => values[cell[axis] + 1])

        for (let axis = 0; axis < 3; axis++) {
          for (const direction of [-1, 1]) {
            const neighbor = [...cell]
            neighbor[axis] += direction
            const boundary = neighbor[axis] < 0 || neighbor[axis] >= cuts[axis].length - 1
            if (boundary || !partAt(...neighbor)) yield { part, cell, low, high, axis, direction }
          }
        }
      }
    }
  }
}

function faceName({ part, cell, axis, direction }) {
  const [x, y] = cell
  const side = direction < 0 ? 'min' : 'max'
  if (part === 'return' && axis === 2 && direction > 0) return 'return-end'
  if (part === 'wall' && axis === 2) return `wall-${direction < 0 ? 'front' : 'back'}-${x}-${y}`
  if (part === 'wall' && axis === 0 && y < lintelRow && x + direction === openingColumn) {
    return `wall-jamb-${direction > 0 ? 'left' : 'right'}-${y}`
  }
  if (part === 'wall' && axis === 1 && x === openingColumn && direction < 0) return 'wall-lintel'
  return `${part}-face-${x}-${y}-${axis}-${side}`
}

export function denseMesh(spec, { wall = true, seal = false } = {}) {
  const left = spec.doorCenter - spec.doorWidth / 2
  const right = spec.doorCenter + spec.doorWidth / 2
  const front = spec.wallZ - spec.wallThickness / 2
  const back = spec.wallZ + spec.wallThickness / 2
  const cuts = [
    [0, left, right, spec.wallWidth - returnWidth, spec.wallWidth],
    [0, courseHeight, spec.doorHeight, spec.wallHeight],
    [front, back, back + returnLength],
  ]

  const returnColumn = cuts[0].length - 2
  const partAt = (x, y, z) => {
    if (z === 1) return x === returnColumn && y === 0 ? 'return' : undefined
    if (wall && (x !== openingColumn || y === lintelRow)) return 'wall'
  }
  const random = seededRelief(spec.seed)
  const mesh = Array.from(exposedFaces(cuts, partAt), (face) => {
    const relief = face.part === 'wall' && face.axis === 2 ? random : undefined
    return faceGrid(faceName(face), face.low, face.high, face.axis, face.direction, relief)
  })

  if (seal) {
    const sealCuts = [[left, right], [0, spec.doorHeight], [spec.wallZ - 0.025, spec.wallZ + 0.025]]
    for (const face of exposedFaces(sealCuts, () => 'fault-seal')) {
      mesh.push(faceGrid(faceName(face), face.low, face.high, face.axis, face.direction))
    }
  }
  return mesh
}
