import { validateBrief } from './brief.js'

const columns = 17
const spacing = 20
const heightStep = 2
const maxRise = 36
const maxTurn = 75 * Math.PI / 180
const radius = 12
const arcStep = 8 * Math.PI / 180
const requiredDistance = 21
const sampledDistance = 24.25
const stateLimit = columns * 61 * 37
const edgeCheckLimit = (columns - 1) * 61 * 37
const degrees = 180 / Math.PI
const radians = Math.PI / 180

function direction(a, b) {
  return Math.atan2(b[1] - a[1], b[0] - a[0])
}

function lexicographic(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

function better(candidate, current) {
  return !current || candidate.cost < current.cost - 1e-9 ||
    (Math.abs(candidate.cost - current.cost) <= 1e-9 && lexicographic(candidate.heights, current.heights) < 0)
}

function finitePathPoint(point) {
  return Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1])
}

function simplify(points) {
  if (!Array.isArray(points) || points.length < 2) return null
  const result = []
  for (const point of points) {
    if (!finitePathPoint(point)) return null
    if (result.length && point[0] <= result.at(-1)[0]) return null
    result.push([...point])
    while (result.length >= 3) {
      const a = result.at(-3), b = result.at(-2), c = result.at(-1)
      const x1 = b[0] - a[0], y1 = b[1] - a[1]
      const x2 = c[0] - b[0], y2 = c[1] - b[1]
      const cross = x1 * y2 - y1 * x2
      const dot = x1 * x2 + y1 * y2
      if (Math.abs(cross) <= 1e-10 * Math.hypot(x1, y1) * Math.hypot(x2, y2)) {
        if (dot <= 0) return null
        result.splice(-2, 1)
      } else break
    }
  }
  return result
}

function turns(points) {
  const angles = points.slice(1).map((point, index) => direction(points[index], point))
  const trims = Array(points.length).fill(0)
  const deltas = Array(points.length).fill(0)
  for (let i = 1; i < points.length - 1; i++) {
    const turn = angles[i] - angles[i - 1]
    const wrapped = Math.atan2(Math.sin(turn), Math.cos(turn))
    if (Math.abs(wrapped) <= 1e-10) continue
    if (Math.abs(wrapped) > maxTurn + 1e-10 || Math.abs(Math.abs(wrapped) - Math.PI) <= 1e-10) return null
    deltas[i] = wrapped
    trims[i] = radius * Math.tan(Math.abs(wrapped) / 2)
  }
  for (let i = 0; i < angles.length; i++) {
    const length = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1])
    if (trims[i] + trims[i + 1] > length + 1e-9) return null
  }
  return { angles, trims, deltas }
}

function station(points, tangent) {
  return [points[0], points[1], tangent * degrees]
}

function pushStation(result, point, tangent, endpoint = false) {
  const previous = result.at(-1)
  const next = station(point, tangent)
  if (previous && Math.hypot(point[0] - previous[0], point[1] - previous[1]) <= 1e-9) {
    const difference = Math.atan2(Math.sin((next[2] - previous[2]) * radians),
      Math.cos((next[2] - previous[2]) * radians))
    if (Math.abs(difference) > 1e-8) return false
    if (endpoint) previous.splice(0, 3, ...next)
    return true
  }
  result.push(next)
  return true
}

function increasingStations(stations, start, end) {
  if (stations[0][0] !== start[0] || stations[0][1] !== start[1] ||
      stations.at(-1)[0] !== end[0] || stations.at(-1)[1] !== end[1]) return false
  for (let i = 0; i < stations.length; i++) {
    const current = stations[i]
    if (current.length !== 3 || !Number.isFinite(current[0]) ||
        !Number.isFinite(current[1]) || !Number.isFinite(current[2]) ||
        (i && current[0] <= stations[i - 1][0])) return false
  }
  return true
}

export function roundArm(points) {
  const path = simplify(points)
  if (!path) return null
  const curve = turns(path)
  if (!curve) return null
  const result = [station(path[0], curve.angles[0])]
  for (let i = 1; i < path.length - 1; i++) {
    const turn = curve.deltas[i]
    if (!turn) continue
    const before = path[i - 1], corner = path[i], after = path[i + 1]
    const incoming = [(corner[0] - before[0]) / Math.hypot(corner[0] - before[0], corner[1] - before[1]),
      (corner[1] - before[1]) / Math.hypot(corner[0] - before[0], corner[1] - before[1])]
    const outgoingLength = Math.hypot(after[0] - corner[0], after[1] - corner[1])
    const outgoing = [(after[0] - corner[0]) / outgoingLength, (after[1] - corner[1]) / outgoingLength]
    const trim = curve.trims[i]
    const start = [corner[0] - incoming[0] * trim, corner[1] - incoming[1] * trim]
    const end = [corner[0] + outgoing[0] * trim, corner[1] + outgoing[1] * trim]
    if (!pushStation(result, start, curve.angles[i - 1])) return null
    const sign = Math.sign(turn)
    const center = [start[0] - incoming[1] * sign * radius, start[1] + incoming[0] * sign * radius]
    const startAngle = Math.atan2(start[1] - center[1], start[0] - center[0])
    const steps = Math.ceil(Math.abs(turn) / arcStep)
    for (let step = 1; step <= steps; step++) {
      const angle = startAngle + turn * step / steps
      const point = step === steps ? end : [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)]
      if (!pushStation(result, point, angle + sign * Math.PI / 2)) return null
    }
  }
  if (!pushStation(result, path.at(-1), curve.angles.at(-1), true)) return null
  return increasingStations(result, path[0], path.at(-1)) ? result : null
}

function orbitSamples(studs) {
  return studs.map(({ radius: r, angle }) => ({
    points: Array.from({ length: 121 }, (_, index) => {
      const rotation = (angle - (index === 120 ? 30 : index / 4)) * radians
      return [r * Math.cos(rotation), r * Math.sin(rotation)]
    }),
    allowance: 2 * r * Math.sin(0.25 * radians / 4),
  }))
}

function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const fraction = Math.max(0, Math.min(1,
    ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(point[0] - a[0] - fraction * dx, point[1] - a[1] - fraction * dy)
}

function segmentMargin(a, b, orbits, threshold) {
  let margin = Infinity
  for (const orbit of orbits) for (const point of orbit.points) {
    const gap = pointSegmentDistance(point, a, b) - threshold
    if (gap < margin) margin = gap
    if (gap < 0) return margin
  }
  return margin
}

function roundedMargin(stations, orbits) {
  let margin = Infinity
  for (let i = 1; i < stations.length; i++) {
    for (const orbit of orbits) {
      const gap = segmentMargin(stations[i - 1], stations[i], [orbit], requiredDistance + orbit.allowance)
      margin = Math.min(margin, gap)
      if (gap < 0) return margin
    }
  }
  return margin
}

function edgeChecker(orbits) {
  const cache = new Map()
  let checks = 0
  return {
    clear(column, from, to) {
      const key = `${column}:${from}:${to}`
      if (!cache.has(key)) {
        checks++
        cache.set(key, segmentMargin([column * spacing, from], [(column + 1) * spacing, to], orbits,
          sampledDistance) >= 0)
      }
      return cache.get(key)
    },
    count: () => checks,
  }
}

function stateKey(height, slope) {
  return `${height}:${slope}`
}

function choosePath(brief, edges) {
  const layers = Array.from({ length: columns }, () => new Map())
  layers[0].set(stateKey(0, 0), { height: 0, slope: 0, cost: 0, heights: [0] })
  let explored = 0
  for (let column = 0; column < columns - 1; column++) {
    for (const current of layers[column].values()) {
      explored++
      const low = Math.max(-brief.blank, current.height - maxRise)
      const high = Math.min(brief.blank, current.height + maxRise)
      const first = Math.ceil(low / heightStep) * heightStep
      for (let next = first; next <= high; next += heightStep) {
        const delta = next - current.height
        if (Math.abs(Math.atan2(delta, spacing) - Math.atan2(current.slope, spacing)) > maxTurn + 1e-12 ||
            !edges.clear(column, current.height, next)) continue
        const candidate = { height: next, slope: delta,
          cost: current.cost + Math.hypot(spacing, delta), heights: [...current.heights, next] }
        const key = stateKey(next, delta)
        if (better(candidate, layers[column + 1].get(key))) layers[column + 1].set(key, candidate)
      }
    }
  }
  explored += layers.at(-1).size
  const winner = [...layers.at(-1).values()].filter(({ height }) => height === 0)
    .reduce((best, candidate) => better(candidate, best) ? candidate : best, null)
  return { winner, explored }
}

function pathPoints(heights) {
  return heights.map((height, index) => [index * spacing, height])
}

export function route(brief) {
  const checked = validateBrief(brief)
  const orbits = orbitSamples(checked.studs)
  const edges = edgeChecker(orbits)
  const { winner, explored } = choosePath(checked, edges)
  const settings = {
    columns, spacing, heightStep, maxRise, maxTurnDegrees: 75, requiredDistance,
    sampledDistance, sampleStepDegrees: 0.25, maxSampleAllowance: Math.max(...orbits.map(({ allowance }) => allowance)),
    stateLimit, edgeCheckLimit, edgeChecks: edges.count(), roundingAttempts: 0,
  }
  if (!winner || explored > stateLimit || edges.count() > edgeCheckLimit) {
    return { found: false, settings, explored, stations: [], margin: null }
  }
  settings.roundingAttempts = 1
  const stations = roundArm(pathPoints(winner.heights))
  if (!stations || stations.length - 1 > 166 || stations.some(([, h]) => Math.abs(h) > checked.blank)) {
    return { found: false, settings, explored, stations: [], margin: null }
  }
  const margin = roundedMargin(stations, orbits)
  if (margin < 0) return { found: false, settings, explored, stations: [], margin: null }
  return { found: true, settings, explored, stations, margin }
}
