import { Line3, Vector3 } from 'three'
import { collisionMesh, contains, intersects, meshPoints, meshTriangles, someFace, triangleTree } from './triangles.js'

const sides = 24
const radius = 8
const xPlane = 645
const sectionTolerance = 0.01
const routeTolerance = 0.10
const degrees = 180 / Math.PI
export const stockStations = [[0, 0, 0], [320, 0, 0]]

function winding(a, b, c) {
  if (b < a && b < c) return b + ':' + c + ':' + a
  if (c < a && c < b) return c + ':' + a + ':' + b
  return a + ':' + b + ':' + c
}

function connected(indices, count) {
  if (indices.length !== count * sides * 6) return false
  const faces = new Set()
  for (let i = 0; i < indices.length; i += 3) faces.add(winding(indices[i], indices[i + 1], indices[i + 2]))
  for (let ring = 0; ring < count - 1; ring++) for (let i = 0; i < sides; i++) {
    const a = ring * sides + i
    const b = ring * sides + (i + 1) % sides
    const c = a + sides
    const d = b + sides
    if (!faces.delete(winding(a, c, b)) || !faces.delete(winding(b, c, d))) return false
  }
  const last = (count - 1) * sides
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides
    if (!faces.delete(winding(count * sides, i, next)) ||
        !faces.delete(winding(count * sides + 1, last + next, last + i))) return false
  }
  return faces.size === 0
}

function recover(points) {
  const center = new Vector3()
  for (const point of points) center.add(point)
  center.divideScalar(sides)
  const phase = points[0].clone().sub(points[12]).normalize()
  const across = points[6].clone().sub(points[18]).normalize()
  const tangent = phase.clone().cross(across).negate().normalize()
  const direction = Math.atan2(tangent.y, -tangent.z) * degrees
  return { center, phase, across, tangent, direction, points }
}

function regular({ center, phase, across, points }) {
  if (phase.distanceTo(new Vector3(1, 0, 0)) > sectionTolerance / radius ||
      Math.abs(across.x) > sectionTolerance / radius || across.y <= 0) return false
  const normal = new Vector3(0, across.y, across.z).normalize()
  const expected = new Vector3()
  const edge = new Line3()
  const nearest = new Vector3()
  return points.every((point, i) => {
    const angle = i * 2 * Math.PI / sides
    expected.copy(center).addScaledVector(normal, radius * Math.sin(angle))
    expected.x += radius * Math.cos(angle)
    edge.set(point, points[(i + 1) % sides]).closestPointToPoint(center, true, nearest)
    return point.distanceTo(expected) <= sectionTolerance && point.distanceTo(center) <= radius + 0.15 &&
      nearest.distanceTo(center) >= radius - 0.15
  })
}

function followsSpan(first, second) {
  const chord = second.center.clone().sub(first.center).normalize()
  const bisector = first.tangent.clone().add(second.tangent).normalize()
  if (first.center.z <= second.center.z || first.tangent.angleTo(second.tangent) * degrees > 8.001 ||
      bisector.angleTo(chord) * degrees > 0.10) return false
  const side = new Vector3()
  return first.points.every((point, i) => side.subVectors(second.points[i], point).dot(chord) > 0)
}

function intersectsItself(points, indices) {
  const faces = meshTriangles(points, indices)
  const tree = triangleTree(faces.slice())
  return faces.some((face) => someFace(tree, face, (a, b) =>
    a.id < b.id && !a.vertices.some((vertex) => b.vertices.includes(vertex)) && intersects(a, b)))
}

function spanLimit({ center }, blank) {
  // Half a float32 unit in the last place at the outer Y and Z coordinates.
  return Math.abs(center.x - xPlane) <= routeTolerance && Math.abs(center.y) <= blank + 0.000004 &&
    center.z <= 0.000016 && center.z >= -320 - 0.000016
}

function matches(ring, [s, h, tangent]) {
  return Math.hypot(ring.center.z + s, ring.center.y - h, ring.center.x - xPlane) <= routeTolerance &&
    Math.abs(ring.direction - tangent) <= 0.10
}

function terminalSockets(rings, parts) {
  for (const [ring, part] of [[rings[0], parts.Hub], [rings.at(-1), parts.Grip]]) {
    const socket = collisionMesh(part)
    if (!contains(ring.center, socket) || !ring.points.every((point) => contains(point, socket))) return false
  }
  return true
}

export function measureTube(parts, blank, stations) {
  const points = meshPoints(parts.Arm, true)
  const indices = parts.Arm.geometry.index.array
  const count = (points.length - 2) / sides
  if (!Number.isInteger(count) || count < 2 || !connected(indices, count)) return { issue: 'arm-connectivity' }
  const rings = Array.from({ length: count }, (_, i) => recover(points.slice(i * sides, (i + 1) * sides)))
  const centreline = rings.map(({ center, direction }) => [-center.z, center.y, direction])
  const issue = tubeIssue(rings, points, indices, parts, blank, stations)
  return { centreline, issue }
}

function tubeIssue(rings, points, indices, parts, blank, stations) {
  if (!rings.every(regular)) return 'arm-section'
  if (!rings.every((ring) => spanLimit(ring, blank))) return 'arm-blank-or-plane'
  const ends = [rings[0], rings.at(-1)]
  if (!ends.every(({ center }, i) => center.distanceTo(new Vector3(xPlane, 0, -320 * i)) <= routeTolerance &&
      center.distanceTo(points.at(i - 2)) <= sectionTolerance) || !terminalSockets(rings, parts)) return 'arm-terminals'
  if (!rings.every((ring, i) => !i || followsSpan(rings[i - 1], ring))) return 'arm-strip'
  if (intersectsItself(points, indices)) return 'arm-self-intersection'
  if (rings.length !== stations.length || !rings.every((ring, i) => matches(ring, stations[i]))) return 'arm-route'
  return null
}
