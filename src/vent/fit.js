import { validateBrief } from './brief.js'
import { decodeVent } from './decode.js'
import { meshPoints, meshTolerance } from './triangles.js'

const radians = Math.PI / 180
// The continuous bounds include the specified 0.00001 mm numerical allowance.
const tolerance = 0.00001
const axialStart = 625
const axialEnd = 775
const outboard = ['Hub', 'Arm', 'Grip']
const inboard = ['Frame', 'BearingL', 'BearingR', 'Axle', 'Sash', 'Glass', 'Rail']

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function segmentPoint(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const fraction = length ? Math.max(0, Math.min(1,
    ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length)) : 0
  return [a[0] + fraction * dx, a[1] + fraction * dy]
}

function pointDistanceSq(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
}

function triangleBounds(points) {
  return [0, 1].map((axis) => [
    Math.min(...points.map((point) => point[axis])), Math.max(...points.map((point) => point[axis])),
  ]).flat()
}

function prepareTriangle(points) {
  return { points, bounds: triangleBounds(points) }
}

function closestTriangle(point, triangle) {
  const [a, b, c] = triangle.points
  const signed = [cross(a, b, point), cross(b, c, point), cross(c, a, point)]
  if (Math.abs(cross(a, b, c)) > 1e-12 &&
      (signed.every((value) => value >= -1e-12) || signed.every((value) => value <= 1e-12))) return point
  return [[a, b], [b, c], [c, a]].map(([start, end]) => segmentPoint(point, start, end))
    .reduce((best, candidate) => pointDistanceSq(point, candidate) < pointDistanceSq(point, best)
      ? candidate : best)
}

function boxDistanceSq(point, bounds) {
  const dx = Math.max(bounds[0] - point[0], 0, point[0] - bounds[1])
  const dy = Math.max(bounds[2] - point[1], 0, point[1] - bounds[3])
  return dx * dx + dy * dy
}

function nearest(point, triangles) {
  let closest = null
  let distanceSq = Infinity
  for (const triangle of triangles) {
    if (boxDistanceSq(point, triangle.bounds) >= distanceSq) continue
    const candidate = closestTriangle(point, triangle)
    const candidateDistance = pointDistanceSq(point, candidate)
    if (candidateDistance < distanceSq) [closest, distanceSq] = [candidate, candidateDistance]
    if (distanceSq === 0) break
  }
  return { point: closest, distance: Math.sqrt(distanceSq) }
}

function sample(studIndex, stud, triangles, angle) {
  const bearing = (stud.angle - angle) * radians
  const centre = [stud.radius * Math.cos(bearing), stud.radius * Math.sin(bearing)]
  const nearestPoint = nearest(centre, triangles)
  const gap = nearestPoint.distance - 10
  return { stud: studIndex, angle, point: nearestPoint.point, gap, lower: gap - tolerance, upper: gap + tolerance }
}

function interval(first, second, radius) {
  const delta = (second.angle - first.angle) * radians
  const allowance = 2 * radius * Math.sin(delta / 4)
  return {
    stud: first.stud, from: first.angle, to: second.angle,
    lower: Math.min(first.gap, second.gap) - allowance - tolerance,
    upper: Math.min(first.gap, second.gap) + tolerance,
  }
}

function straddles(bounds, value) {
  return bounds.lower <= value && bounds.upper >= value
}

function crossesContact(first, second) {
  return first.upper > 0 && second.upper <= 0 || second.upper > 0 && first.upper <= 0
}

function refine(first, second, stud, triangles, depth, samples) {
  const bounds = interval(first, second, stud.radius)
  const canRefine = depth < 8 && (straddles(bounds, 0) || straddles(bounds, 3) || crossesContact(first, second))
  if (!canRefine) return
  const middle = sample(first.stud, stud, triangles, (first.angle + second.angle) / 2)
  samples.set(middle.angle, middle)
  refine(first, middle, stud, triangles, depth + 1, samples)
  refine(middle, second, stud, triangles, depth + 1, samples)
}

function intervals(samples, radius) {
  return samples.slice(1).map((entry, index) => interval(samples[index], entry, radius))
}

function studSweep(studIndex, stud, triangles) {
  const samples = new Map(Array.from({ length: 121 }, (_, index) => {
    const angle = index === 120 ? 30 : index / 4
    const entry = sample(studIndex, stud, triangles, angle)
    return [angle, entry]
  }))
  const coarse = [...samples.values()]
  for (let i = 0; i < coarse.length - 1; i++) refine(coarse[i], coarse[i + 1], stud, triangles, 0, samples)
  const ordered = [...samples.values()].sort((a, b) => a.angle - b.angle)
  const bounds = intervals(ordered, stud.radius)
  const closest = ordered.reduce((best, entry) => entry.gap < best.gap ? entry : best)
  return {
    samples: ordered,
    lower: Math.min(...bounds.map(({ lower }) => lower)),
    upper: Math.min(...bounds.map(({ upper }) => upper)),
    closest,
    intervals: bounds,
  }
}

function contactSummary(studs) {
  const witnesses = studs.flatMap(({ samples }) => samples.filter(({ upper }) => upper <= 0))
    .sort((a, b) => a.angle - b.angle || a.stud - b.stud)
  const uncertain = studs.flatMap(({ intervals: spans }) => spans.filter(({ lower, upper }) => lower <= 0 && upper > 0))
    .sort((a, b) => a.from - b.from || a.stud - b.stud)
  return {
    contact: witnesses.length ? 'confirmed' : uncertain.length ? 'unresolved' : 'clear',
    contactWitness: witnesses[0] ?? null,
    uncertain,
  }
}

function contactBracket(witness, results) {
  if (!witness) return null
  const earlier = results.flatMap(({ intervals: entries }) => entries)
    .filter(({ lower, from }) => lower <= 0 && from < witness.angle)
    .sort((a, b) => a.from - b.from || a.stud - b.stud)[0]
  return { stud: witness.stud, from: earlier?.from ?? witness.angle, to: witness.angle }
}

function earliestUncertain(spans, before = Infinity) {
  const first = spans.find(({ from }) => from < before)
  return first ? { stud: first.stud, from: first.from, to: first.to } : null
}

function firstContact(bracket) {
  if (!bracket || bracket.to - bracket.from > 0.01) return null
  return bracket
}

export function sweep(triangles, studs) {
  const prepared = triangles.map(prepareTriangle)
  const results = studs.map((stud, index) => studSweep(index, stud, prepared))
  const { contact, contactWitness, uncertain } = contactSummary(results)
  const candidate = contactBracket(contactWitness, results)
  const first = firstContact(candidate)
  const reason = results.every(({ lower }) => lower >= 3) ? 'clear'
    : results.some(({ upper }) => upper < 3) ? 'violation' : 'unresolved'
  return {
    reason,
    studs: results.map(({ samples, lower, upper, closest }) => ({ samples, lower, upper, closest })),
    contact,
    firstContact: first,
    earlierUncertain: first ? null : earliestUncertain(uncertain, contactWitness?.angle ?? Infinity),
    contactWitness,
  }
}

function projectedTriangles(mesh, points, boundaryOnly = false) {
  const indices = mesh.geometry.index.array
  const triangles = []
  for (let i = 0; i < indices.length; i += 3) {
    const vertices = [indices[i], indices[i + 1], indices[i + 2]].map((index) => points[index])
    if (boundaryOnly) {
      const edge = vertices.filter(({ x }) => Math.abs(x - axialStart) <= meshTolerance)
      if (!edge.length) continue
      const projected = edge.map(({ y, z }) => [-z, y])
      const unique = projected.filter((point, index) => projected.findIndex((other) =>
        pointDistanceSq(point, other) <= meshTolerance ** 2) === index)
      while (unique.length < 3) unique.push(unique.at(-1))
      triangles.push(unique.slice(0, 3))
    } else triangles.push(vertices.map(({ y, z }) => [-z, y]))
  }
  return triangles
}

function axialSpan(parts) {
  const points = Object.fromEntries([...outboard, ...inboard].map((name) =>
    [name, meshPoints(parts[name], true)]))
  for (const name of outboard) {
    if (points[name].some(({ x }) => x < axialStart || x > axialEnd)) return false
  }
  if (points.Axle.some(({ x }) => x > axialStart)) return false
  for (const name of inboard) {
    if (name === 'Axle') continue
    const indices = parts[name].geometry.index.array
    for (let i = 0; i < indices.length; i += 3) {
      const xs = [indices[i], indices[i + 1], indices[i + 2]].map((index) => points[name][index].x)
      if (Math.min(...xs) <= axialEnd && Math.max(...xs) >= axialStart) return false
    }
  }
  return { points }
}

function measurement(reason, metrics) {
  return { passed: reason === 'clear', reason, metrics }
}

export async function fit(bytes, brief) {
  const checkedBrief = validateBrief(brief)
  const decoded = await decodeVent(bytes)
  const metrics = {
    validation: decoded.validation,
    storedTriangles: decoded.storedTriangles,
    instancedTriangles: decoded.instancedTriangles,
  }
  if (decoded.premise) return measurement('failed-premise', { ...metrics, premise: decoded.premise })
  if (decoded.validation.errors) return measurement('failed-premise', {
    ...metrics, premise: { code: 'invalid-format', details: 'GLB validation failed' },
  })
  const span = axialSpan(decoded.parts)
  if (!span) return measurement('failed-premise', {
    ...metrics, premise: { code: 'axial-span', details: 'Moving and stationary geometry touches or crosses the fixed X=625..775 mm site span' },
  })
  const triangles = outboard.flatMap((name) => projectedTriangles(decoded.parts[name], span.points[name]))
  triangles.push(...projectedTriangles(decoded.parts.Axle, span.points.Axle, true))
  const measured = sweep(triangles, checkedBrief.studs)
  return measurement(measured.reason, { ...metrics, ...measured })
}
