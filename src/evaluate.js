import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Box3, Line3, LoadingManager, Triangle, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import validator from 'gltf-validator'

const capsule = {
  radiusMeters: 0.3,
  heightMeters: 1.8,
  axisYMeters: [0.3, 1.5],
  eyeHeightMeters: 1.6,
  contactToleranceMeters: 0.000001,
}
const contactRadius = capsule.radiusMeters + capsule.contactToleranceMeters
const radiusSquared = contactRadius ** 2
const minimumReduction = 0.8

function edges(vertices) {
  return vertices.map((vertex, index) => new Line3(vertex, vertices[(index + 1) % vertices.length]))
}

function touches(rectangle, broadPhase, corners, rectangleEdges, { bounds, triangle, sides }) {
  if (!broadPhase.intersectsBox(bounds)) return false
  if (rectangle.intersectsTriangle(triangle)) return true

  // Disjoint polygons reach their minimum distance at a vertex/face or edge/edge pair.
  const nearest = new Vector3()
  const nearRectangle = [triangle.a, triangle.b, triangle.c].some((point) =>
    rectangle.clampPoint(point, nearest).distanceToSquared(point) <= radiusSquared)
  const nearTriangle = corners.some((point) =>
    triangle.closestPointToPoint(point, nearest).distanceToSquared(point) <= radiusSquared)
  return nearRectangle || nearTriangle || rectangleEdges.some((side) =>
    sides.some((edge) => side.distanceSqToLine3(edge) <= radiusSquared))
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
  const contactToleranceMeters = expectedPass ? null : spec.reference.toleranceMeters
  let diagnostic = null
  if (observedPass === null) diagnostic = 'Export unavailable for sweep'
  else if (expectedPass && !observedPass) diagnostic = 'Door route is blocked'
  else if (!expectedPass && observedPass) diagnostic = 'Wall route is open'
  else if (firstContact && Math.abs(firstContact[2] - expectedContactZ) > contactToleranceMeters) {
    diagnostic = 'First contact is outside the expected wall face tolerance'
  }
  return { probe, direction, start, end, firstContact, expectedPass, observedPass, expectedContactZ,
    contactToleranceMeters, passed: diagnostic === null, diagnostic }
}

function routes(triangles, spec) {
  return [['door', spec.doorCenter, true], ['wall', spec.wallProbeX, false]].flatMap(
    ([probe, x, expectedPass]) => {
      const near = [x, capsule.eyeHeightMeters, spec.wallZ - 2.6]
      const far = [x, capsule.eyeHeightMeters, spec.wallZ + 2.6]
      return [['forward', near, far], ['reverse', far, near]].map(([direction, start, end]) =>
        routeResult(triangles, spec, probe, direction, start, end, expectedPass))
    })
}

function worldGeometry(scene) {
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

function measurement(label, expectedMeters, measuredMeters, errorMeters, extra, tolerance) {
  const passed = errorMeters !== null && errorMeters <= tolerance
  const diagnostic = measuredMeters === null ? 'Missing ' + label + ' witness' :
    passed ? null : label + ' exceeds dimension tolerance'
  return { expectedMeters, measuredMeters, errorMeters, passed, diagnostic, ...extra }
}

function dimensions(witnesses, { jambX, spanMeters, toleranceMeters }) {
  const jambs = ['left', 'right'].map((side, i) => {
    const patches = [0, 1].map((row) => `wall-jamb-${side}-${row}`)
    const missing = patches.filter((name) => witnesses.get(name)?.isEmpty() !== false)
    if (missing.length) {
      return measurement(`${side} jamb (${missing.join(', ')})`, jambX[i], null, null,
        { side, xRange: null }, toleranceMeters)
    }
    const [lower, upper] = patches.map((name) => witnesses.get(name))
    const xRange = [Math.min(lower.min.x, upper.min.x), Math.max(lower.max.x, upper.max.x)]
    const midpoint = (xRange[0] + xRange[1]) / 2
    const error = Math.max(...xRange.map((x) => Math.abs(x - jambX[i])))
    return measurement(side + ' jamb', jambX[i], midpoint, error, { side, xRange }, toleranceMeters)
  })

  const bounds = witnesses.get('return-end')
  const yEndpoints = !bounds || bounds.isEmpty() ? null : [bounds.min.y, bounds.max.y]
  const height = yEndpoints ? yEndpoints[1] - yEndpoints[0] : null
  const error = height === null ? null : Math.abs(height - spanMeters)
  const span = measurement('return span', spanMeters, height, error, { yEndpoints }, toleranceMeters)
  return { passed: jambs.every((jamb) => jamb.passed) && span.passed, toleranceMeters, jambs, span }
}

async function inspect(directory, name, spec) {
  const file = name + '.glb'
  const asset = { file, sha256: null, triangles: null, wallTriangles: null,
    validation: { passed: false, diagnostics: [] } }
  let geometry
  try {
    const bytes = new Uint8Array(await readFile(join(directory, file)))
    asset.sha256 = createHash('sha256').update(bytes).digest('hex')
    if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'glTF') throw new Error('Invalid GLB header')
    const result = await validator.validateBytes(bytes, { uri: file })
    asset.validation.diagnostics = result.issues.messages
    if (result.issues.numErrors === 0) {
      const manager = new LoadingManager().setURLModifier(() => {
        throw new Error('Expected a self-contained GLB')
      })
      const { scene, parser } = await new GLTFLoader(manager).parseAsync(bytes.buffer, '')
      const counts = storedTriangles(parser.json)
      if (name !== 'dense') geometry = worldGeometry(scene)
      Object.assign(asset, counts)
      asset.validation.passed = true
    }
  } catch (error) {
    asset.validation.diagnostics.push({ message: error.message })
  }

  if (name !== 'dense') {
    asset.dimensions = dimensions(geometry?.witnesses ?? new Map(), spec.reference)
    asset.routes = routes(geometry?.triangles, spec)
  }
  return asset
}

function storedTriangles({ meshes = [], accessors = [], nodes = [] }) {
  const wallMeshes = new Set(nodes.filter((node) => node.name?.startsWith('wall-')).map((node) => node.mesh))
  let triangles = 0
  let wallTriangles = 0
  for (const [index, mesh] of meshes.entries()) {
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4) throw new Error('Expected GLB triangle primitives')
      const count = accessors[primitive.indices ?? primitive.attributes.POSITION].count / 3
      triangles += count
      if (wallMeshes.has(index)) wallTriangles += count
    }
  }
  return { triangles, wallTriangles }
}

export async function evaluate(directory, spec) {
  const [dense, environment, collision] = await Promise.all(
    ['dense', 'environment', 'collision'].map((name) => inspect(directory, name, spec)))
  const paths = [...environment.routes, ...collision.routes]
  const doorOpen = paths.filter(({ probe }) => probe === 'door').every(({ passed }) => passed)
  const wallSolid = paths.filter(({ probe }) => probe === 'wall').every(({ passed }) => passed)
  const dimensionsPassed = environment.dimensions.passed && collision.dimensions.passed
  const fraction = dense.triangles > 0 && environment.triangles !== null ?
    (dense.triangles - environment.triangles) / dense.triangles : null
  const reduction = { fraction, minimum: minimumReduction, passed: fraction !== null && fraction >= minimumReduction }
  const valid = [dense, environment, collision].every(({ validation }) => validation.passed)
  return { fixture: spec.id, passed: valid && doorOpen && wallSolid && dimensionsPassed && reduction.passed,
    doorOpen, wallSolid, dimensionsPassed, reduction, capsule: structuredClone(capsule), exports: { dense, environment, collision } }
}
