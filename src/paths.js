import { Box3, Line3, Triangle, Vector3 } from 'three'

export const capsule = {
  radiusMeters: 0.3,
  heightMeters: 1.8,
  axisYMeters: [0.3, 1.5],
  eyeHeightMeters: 1.6,
  contactToleranceMeters: 0.000001,
}

const contactRadius = capsule.radiusMeters + capsule.contactToleranceMeters
const routeExtentMeters = 2.6
const wallToleranceMeters = 0.02

export function probeSpec(doorCenter, wallProbeX, wallZ, wallThickness) {
  const values = { doorCenter, wallProbeX, wallZ, wallThickness }
  for (const [name, value] of Object.entries(values)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(`${name} must be a finite number of metres`)
    }
  }
  if (doorCenter === wallProbeX) throw new RangeError('Door and wall probes must have distinct X positions')
  if (wallThickness <= 0) throw new RangeError('Wall thickness must be positive')
  if (wallThickness / 2 + contactRadius >= routeExtentMeters) {
    throw new RangeError('Wall leaves insufficient clear route start distance')
  }
  if (wallZ - routeExtentMeters === wallZ + routeExtentMeters) {
    throw new RangeError('Wall centre Z collapses the route endpoints at this precision')
  }
  if ([doorCenter, wallProbeX].some((x) => x - contactRadius === x + contactRadius)) {
    throw new RangeError('Probe X collapses capsule endpoints at this precision')
  }
  return { doorCenter, wallProbeX, wallZ, wallThickness,
    reference: { toleranceMeters: wallToleranceMeters } }
}

function edges(vertices) {
  return vertices.map((vertex, index) => new Line3(vertex, vertices[(index + 1) % vertices.length]))
}

function touches(rectangle, broadPhase, corners, rectangleEdges, { bounds, triangle, sides }) {
  if (!broadPhase.intersectsBox(bounds)) return false
  if (rectangle.intersectsTriangle(triangle)) return true

  // Disjoint polygons reach their minimum distance at a vertex/face or edge/edge pair.
  const nearest = new Vector3()
  const nearRectangle = [triangle.a, triangle.b, triangle.c].some((point) =>
    rectangle.clampPoint(point, nearest).distanceToSquared(point) <= contactRadius ** 2)
  const nearTriangle = corners.some((point) =>
    triangle.closestPointToPoint(point, nearest).distanceToSquared(point) <= contactRadius ** 2)
  return nearRectangle || nearTriangle || rectangleEdges.some((side) =>
    sides.some((edge) => side.distanceSqToLine3(edge) <= contactRadius ** 2))
}

function sweep(triangles, start, end) {
  const [x, eye, startZ] = start
  const endZ = end[2]
  const [bottom, top] = capsule.axisYMeters
  const rectangle = new Box3()
  const broadPhase = new Box3()
  const overlapsPrefix = (fraction) => {
    const z = startZ + fraction * (endZ - startZ)
    const low = Math.min(startZ, z)
    const high = Math.max(startZ, z)
    rectangle.min.set(x, bottom, low)
    rectangle.max.set(x, top, high)
    broadPhase.copy(rectangle).expandByScalar(contactRadius)
    const corners = [new Vector3(x, bottom, low), new Vector3(x, top, low),
      new Vector3(x, top, high), new Vector3(x, bottom, high)]
    const rectangleEdges = edges(corners)
    return triangles.some((surface) => touches(rectangle, broadPhase, corners, rectangleEdges, surface))
  }

  if (!overlapsPrefix(1)) return null
  if (overlapsPrefix(0)) return start
  let clear = 0
  let contact = 1
  while (Math.abs(endZ - startZ) * (contact - clear) > capsule.contactToleranceMeters) {
    const middle = (clear + contact) / 2
    if (overlapsPrefix(middle)) contact = middle
    else clear = middle
  }
  return [x, eye, startZ + contact * (endZ - startZ)]
}

function routeResult(triangles, spec, probe, direction, start, end, expectedPass) {
  // This is the camera position at capsule contact, not a point on the surface.
  const firstContact = triangles ? sweep(triangles, start, end) : null
  const observedPass = triangles ? firstContact === null : null
  const approachSide = Math.sign(start[2] - end[2])
  const expectedContactZ = expectedPass ? null :
    spec.wallZ + approachSide * (spec.wallThickness / 2 + capsule.radiusMeters)
  const contactToleranceMeters = expectedPass ? null :
    spec.reference?.toleranceMeters ?? wallToleranceMeters
  let diagnostic = null
  if (observedPass === null) diagnostic = 'Export unavailable for sweep'
  else if (firstContact === start) diagnostic = 'Route starts in contact'
  else if (expectedPass && !observedPass) diagnostic = 'Door route is blocked'
  else if (!expectedPass && observedPass) diagnostic = 'Wall route is open'
  else if (firstContact && Math.abs(firstContact[2] - expectedContactZ) > contactToleranceMeters) {
    diagnostic = 'First contact is outside the expected wall face tolerance'
  }
  return { probe, direction, start, end, firstContact, expectedPass, observedPass, expectedContactZ,
    contactToleranceMeters, passed: diagnostic === null, diagnostic }
}

export function routes(triangles, spec) {
  return [['door', spec.doorCenter, true], ['wall', spec.wallProbeX, false]].flatMap(
    ([probe, x, expectedPass]) => {
      const near = [x, capsule.eyeHeightMeters, spec.wallZ - routeExtentMeters]
      const far = [x, capsule.eyeHeightMeters, spec.wallZ + routeExtentMeters]
      return [['forward', near, far], ['reverse', far, near]].map(([direction, start, end]) =>
        routeResult(triangles, spec, probe, direction, start, end, expectedPass))
    })
}

export function worldGeometry(scene) {
  const triangles = []
  const witnesses = new Map()
  scene.updateMatrixWorld(true)
  scene.traverse((node) => {
    if (!node.isMesh) return
    if (node.isInstancedMesh || node.isSkinnedMesh) throw new Error('Expected static triangle meshes')
    const { index } = node.geometry
    const positions = node.geometry.getAttribute('position')
    const vertices = Array.from({ length: positions.count }, (_, i) =>
      new Vector3().fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld))
    const vertexAt = (i) => vertices[index ? index.getX(i) : i]
    const bounds = witnesses.get(node.name) ?? new Box3()
    for (let i = 0; i < (index?.count ?? positions.count); i += 3) {
      const points = [vertexAt(i), vertexAt(i + 1), vertexAt(i + 2)]
      triangles.push({ triangle: new Triangle(...points), bounds: new Box3().setFromPoints(points),
        sides: edges(points) })
      for (const point of points) bounds.expandByPoint(point)
    }
    witnesses.set(node.name, bounds)
  })
  return { triangles, witnesses }
}

export function waistSegments(triangles) {
  const y = 0.97
  const epsilon = 1e-7
  const result = []
  for (const { triangle } of triangles) {
    const vertices = [triangle.a, triangle.b, triangle.c]
    const points = []
    const add = (point) => {
      if (!points.some((other) => other.distanceToSquared(point) <= epsilon ** 2)) points.push(point)
    }
    for (let index = 0; index < 3; index++) {
      const a = vertices[index]
      const b = vertices[(index + 1) % 3]
      const da = a.y - y
      const db = b.y - y
      if (Math.abs(da) <= epsilon && Math.abs(db) <= epsilon) {
        add(a)
        add(b)
      } else if (Math.abs(da) <= epsilon) add(a)
      else if (Math.abs(db) <= epsilon) add(b)
      else if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        add(a.clone().lerp(b, da / (da - db)))
      }
    }
    if (points.length < 2) continue
    if (points.length === 3) {
      for (let i = 0; i < points.length; i++) {
        const a = points[i]
        const b = points[(i + 1) % points.length]
        if (a.distanceToSquared(b) > epsilon ** 2) result.push([a, b].map(({ x, z }) => [x, y, z]))
      }
    } else if (points.length === 2 && points[0].distanceToSquared(points[1]) > epsilon ** 2) {
      result.push(points.slice(0, 2).map(({ x, z }) => [x, y, z]))
    }
  }
  return result
}

function clipAxis(segment, axis, minimum, maximum) {
  const [a, b] = segment
  const delta = b[axis] - a[axis]
  if (Math.abs(delta) < 1e-12) return a[axis] < minimum || a[axis] > maximum ? null : segment
  let low = (minimum - a[axis]) / delta
  let high = (maximum - a[axis]) / delta
  if (low > high) [low, high] = [high, low]
  low = Math.max(0, low)
  high = Math.min(1, high)
  if (low > high) return null
  const at = (fraction) => a.map((value, index) => value + fraction * (b[index] - value))
  return [at(low), at(high)]
}

function visibleSupport(triangles, spec) {
  if (!triangles?.length) return { passed: false, diagnostic: 'Export has no visible wall segments' }
  const depth = spec.wallThickness / 2 + wallToleranceMeters
  const left = spec.doorCenter - capsule.radiusMeters
  const right = spec.doorCenter + capsule.radiusMeters
  let leftVisible = false
  let rightVisible = false
  for (const segment of waistSegments(triangles)) {
    const inDepth = clipAxis(segment, 2, spec.wallZ - depth, spec.wallZ + depth)
    if (!inDepth) continue
    const leftPart = clipAxis(inDepth, 0, -Infinity, left)
    const rightPart = clipAxis(inDepth, 0, right, Infinity)
    if (leftPart && Math.abs(leftPart[0][0] - leftPart[1][0]) > 1e-9) leftVisible = true
    if (rightPart && Math.abs(rightPart[0][0] - rightPart[1][0]) > 1e-9) rightVisible = true
    if (leftVisible && rightVisible) break
  }
  const missing = []
  if (!leftVisible) missing.push('left')
  if (!rightVisible) missing.push('right')
  return { passed: missing.length === 0,
    diagnostic: missing.length ? `Missing visible wall segments on the ${missing.join(' and ')} side` : null }
}

export function checkPaths(environment, collision, spec) {
  const environmentRoutes = routes(environment, spec)
  const collisionRoutes = routes(collision, spec)
  const support = visibleSupport(environment, spec)
  const allRoutes = [...environmentRoutes, ...collisionRoutes]
  return { passed: support.passed && allRoutes.length === 8 && allRoutes.every(({ passed }) => passed),
    support, exports: { environment: { routes: environmentRoutes }, collision: { routes: collisionRoutes } } }
}
