import { isDeepStrictEqual } from 'node:util'
import { AnimationMixer, Box3, LoopOnce, Vector3 } from 'three'
import { validateBrief } from './brief.js'
import { decodeVent } from './decode.js'
import { collision, collisionMesh, meshPoints, meshTolerance, overlaps } from './triangles.js'
import { measureTube, stockStations } from './tube.js'

const fixed = ['Frame', 'BearingL', 'BearingR']
const moving = ['Axle', 'Sash', 'Glass', 'Rail', 'Hub', 'Arm', 'Grip']
const radians = Math.PI / 180
const dimensionTolerance = 0.10
const near = (actual, expected) => Math.abs(actual - expected) <= dimensionTolerance
const nearPoint = (point, expected) => point.toArray().every((value, i) => near(value, expected[i]))
const result = (reason, metrics) => ({ passed: reason === 'pass', reason, metrics })

function axleRim(edges, points) {
  if (edges.length !== 24 || edges.some((edge) => edge.some((i) => points[i].x !== 625))) return false
  const next = new Map(edges)
  if (next.size !== edges.length) return false
  const [[start]] = edges
  let vertex = start
  do {
    const successor = next.get(vertex)
    if (successor === undefined) return false
    next.delete(vertex)
    vertex = successor
  } while (vertex !== start)
  return next.size === 0
}

function surfaceTopology(mesh, points) {
  const indices = mesh.geometry.index.array
  if (new Set(indices).size !== points.length) return false
  const edges = new Map()
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.subarray(i, i + 3)
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = Math.min(from, to) * points.length + Math.max(from, to)
      if (!edges.has(key)) edges.set(key, [from, to])
      else if (edges.get(key)?.[0] === to) edges.set(key, null)
      else return false
    }
  }
  const boundary = [...edges.values()].filter(Boolean)
  return boundary.length === 0 || (mesh.name === 'Axle' && axleRim(boundary, points))
}

function surface(mesh) {
  const { attributes, index } = mesh.geometry
  const points = meshPoints(mesh)
  const { normal } = attributes
  if (points.some((point) => point.length() > 2000) || normal?.count !== points.length) return false
  const normals = points.map((_, i) => new Vector3().fromBufferAttribute(normal, i))
  if (normals.some((value) => Math.abs(value.lengthSq() - 1) > 0.002)) return false
  const ab = new Vector3()
  const ac = new Vector3()
  const sum = new Vector3()
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2)
    ab.subVectors(points[b], points[a]).cross(ac.subVectors(points[c], points[a]))
    if (ab.lengthSq() <= 1e-16 || ab.dot(sum.copy(normals[a]).add(normals[b]).add(normals[c])) <= 0) return false
  }
  return surfaceTopology(mesh, points)
}

function standardFinish({ isMeshStandardMaterial, color, roughness }) {
  return isMeshStandardMaterial && color.getHex() !== 0 && !(roughness <= 0 || roughness > 1)
}

function finish(mesh) {
  const { opacity, transparent, metalness, vertexColors } = mesh.material
  if (!standardFinish(mesh.material)) return false
  if (mesh.name === 'Glass') return transparent && opacity > 0 && opacity < 1 && metalness < 0.2
  return !transparent && opacity === 1 && vertexColors &&
    (mesh.name === 'Grip' ? metalness < 0.2 : metalness >= 0.4)
}

function bearingCentre(mesh, points, bounds) {
  const ends = points.filter(({ x }) => near(x, bounds.min.x) || near(x, bounds.max.x))
  if (!ends.length) return false
  const centre = ends.reduce((total, point) => total.add(point), new Vector3()).divideScalar(ends.length)
  const expectedX = mesh.name === 'BearingL' ? -570 : 570
  return nearPoint(centre, [expectedX, 0, 0]) && near(bounds.max.x - bounds.min.x, 80)
}

function dimensions(parts, admitted) {
  const measures = {}
  const issues = []
  for (const name of ['Frame', 'BearingL', 'BearingR', 'Rail', 'Axle', 'Hub', 'Grip']) {
    if (!admitted.has(name)) continue
    const points = meshPoints(parts[name], true)
    const bounds = new Box3().setFromPoints(points)
    const centre = bounds.getCenter(new Vector3())
    const size = bounds.getSize(new Vector3())
    measures[name] = { centre: centre.toArray(), size: size.toArray() }
    if (!dimensionIsValid(parts[name], points, bounds, centre, size)) issues.push(name + '-dimensions')
  }
  return { measures, issues }
}

function frameBoundsMatch({ min, max }) {
  return near(min.x, -600) && near(max.x, 600) && near(min.z, -850) && near(max.z, 50)
}

function dimensionIsValid(mesh, points, bounds, centre, size) {
  switch (mesh.name) {
    case 'Frame':
      return frameBoundsMatch(bounds)
    case 'BearingL':
    case 'BearingR':
      return bearingCentre(mesh, points, bounds)
    case 'Rail':
      return nearPoint(centre, [0, 0, -800]) && nearPoint(size, [1040, 36, 52])
    case 'Axle':
      return nearPoint(centre, [0, 0, 0]) && nearPoint(size, [1250, 36, 36])
    case 'Hub':
      return nearPoint(centre, [690, 0, 0]) && nearPoint(size, [130, 72, 72])
    case 'Grip':
      return nearPoint(centre, [690, 0, -320]) && nearPoint(size, [130, 38, 38])
  }
}

function regionInside(region, min, max) {
  return ['x', 'y', 'z'].every((key, i) => region.min[key] >= min[i] - meshTolerance &&
    region.max[key] <= max[i] + meshTolerance)
}

function allowedContact(still, driven, angle, region) {
  if (driven === 'Axle' && still.startsWith('Bearing')) {
    const x = still === 'BearingL' ? -565 : 565
    const distance = (axis) => Math.max(region.min[axis], -region.max[axis], 0)
    // The innermost point of a 24-sided 18 mm shaft is at the middle of a facet.
    return regionInside(region, [x - 10, -18, -18], [x + 10, 18, 18]) &&
      Math.hypot(distance('y'), distance('z')) >= 18 * Math.cos(Math.PI / 24) - meshTolerance
  }
  return still === 'Frame' && driven === 'Rail' && angle === 0 && [-420, 420].some((x) =>
    regionInside(region, [x - 30, -18, -825], [x + 30, -18, -775]))
}

function poseContacts(parts, angle, fixedMeshes) {
  const contacts = []
  for (const driven of moving) {
    const points = meshPoints(parts[driven], true)
    const bounds = new Box3().setFromPoints(points)
    const candidates = fixed.filter((still) => overlaps(bounds, fixedMeshes[still].bounds))
    if (!candidates.length) continue
    const mesh = collisionMesh(parts[driven], points)
    for (const still of candidates) {
      const kind = collision(mesh, fixedMeshes[still], (region) => allowedContact(still, driven, angle, region))
      if (kind) contacts.push({ fixed: still, moving: driven, kind })
    }
  }
  return contacts
}

function sweep({ scene, clip, parts }) {
  const rail = parts.Rail
  const fixedMeshes = Object.fromEntries(fixed.map((name) => [name, collisionMesh(parts[name])]))
  const restMatrices = fixed.map((name) => parts[name].matrixWorld.clone())
  rail.geometry.computeBoundingBox()
  const centre = rail.geometry.boundingBox.getCenter(new Vector3())
  const mixer = new AnimationMixer(scene)
  mixer.clipAction(clip).setLoop(LoopOnce, 1).play().clampWhenFinished = true
  const times = Array.from({ length: 13 }, (_, i) => i / 6)
  return times.map((time, i) => {
    mixer.setTime(time)
    scene.updateMatrixWorld(true)
    const angle = Math.min(i, 12 - i) * 5
    const actualAngle = 2 * Math.atan2(parts.Shaft.quaternion.x, parts.Shaft.quaternion.w) / radians
    const lift = centre.clone().applyMatrix4(rail.matrixWorld).y * 1000
    const error = Math.abs(lift - 800 * Math.sin(angle * radians))
    const stationary = fixed.every((name, j) => parts[name].matrixWorld.equals(restMatrices[j]))
    return { time, angle, actualAngle, lift, error, stationary, contacts: poseContacts(parts, angle, fixedMeshes) }
  })
}

function geometryData({ attributes, index }) {
  const fields = Object.fromEntries(Object.entries(attributes).map(([key, attribute]) =>
    [key, [attribute.itemSize, attribute.normalized, ...attribute.array]]))
  return { fields, indices: Array.from(index.array) }
}

function materialData(material) {
  const { uuid, metadata, ...data } = material.toJSON()
  return data
}

function differences(stock, revised) {
  const changed = []
  for (const [name, part] of Object.entries(stock.parts)) {
    const other = revised.parts[name]
    if (!part.matrix.equals(other.matrix)) changed.push(name + '-transform')
    if (!part.isMesh) continue
    if (!isDeepStrictEqual(materialData(part.material), materialData(other.material))) changed.push(name + '-material')
    if (name !== 'Arm' && !isDeepStrictEqual(geometryData(part.geometry), geometryData(other.geometry))) {
      changed.push(name + '-geometry')
    }
  }
  const clipData = (clip) => [clip.name, clip.duration, ...clip.tracks.map((track) =>
    [track.name, track.getInterpolation(), Array.from(track.times), Array.from(track.values)])]
  if (!isDeepStrictEqual(clipData(stock.clip), clipData(revised.clip))) changed.push('clip')
  return changed
}

function revisionInput(revision) {
  if (revision === null) return stockStations
  if (!(revision.stock instanceof Uint8Array) || !Array.isArray(revision.stations) || revision.stations.length < 2) {
    throw new TypeError('Expected stock bytes and ordered revision stations')
  }
  for (const station of revision.stations) {
    if (!Array.isArray(station) || station.length !== 3 || ![...station].every(Number.isFinite)) {
      throw new TypeError('Expected finite revision station triples')
    }
  }
  return revision.stations
}

function baseMetrics({ validation, premise, storedTriangles, instancedTriangles }) {
  return { validation, storedTriangles, instancedTriangles, ...(premise && { premise }) }
}

function precheck(decoded) {
  if (decoded.premise) return 'failed-premise'
  if (decoded.validation.errors) return 'validator-errors'
  if (decoded.storedTriangles > 15000) return 'triangle-budget'
  return null
}

function quality(decoded, brief, stations, metrics) {
  const { parts } = decoded
  const issues = []
  const admitted = new Set()
  for (const name of [...fixed, ...moving]) {
    if (surface(parts[name])) admitted.add(name)
    else issues.push(name + '-surface')
    if (!finish(parts[name])) issues.push(name + '-finish')
  }
  const { measures, issues: badDimensions } = dimensions(parts, admitted)
  const tube = ['Arm', 'Hub', 'Grip'].every((name) => admitted.has(name))
    ? measureTube(parts, brief.blank, stations) : null
  issues.push(...badDimensions)
  if (tube?.issue) issues.push(tube.issue)
  const poses = admitted.size === fixed.length + moving.length ? sweep(decoded) : []
  if (poses.some(({ angle, actualAngle, error, stationary, contacts }) =>
    Math.abs(angle - actualAngle) > 0.001 || error > 2 || !stationary ||
    contacts.some(({ kind }) => kind !== 'allowed'))) issues.push('pose')
  return { ...metrics, dimensions: measures, tube, poses, issues }
}

export async function motion(bytes, brief, revision = null) {
  const checkedBrief = validateBrief(brief)
  const stations = revisionInput(revision)
  const decoded = await decodeVent(bytes)
  const reason = precheck(decoded)
  const measured = baseMetrics(decoded)
  if (reason) return result(reason, measured)

  let stock
  let stockQuality
  if (revision) {
    stock = await decodeVent(revision.stock)
    const metrics = baseMetrics(stock)
    const failure = precheck(stock)
    stockQuality = failure ? { ...metrics, reason: failure } : quality(stock, checkedBrief, stockStations, metrics)
    // The clip sweep ends at the closed key, leaving local matrices available for comparison.
    if (!failure && stockQuality.issues.length === 0) measured.revisionChanges = differences(stock, decoded)
  }
  const metrics = quality(decoded, checkedBrief, stations, measured)
  if (stockQuality?.reason || stockQuality?.issues.length) {
    metrics.stock = stockQuality
    metrics.issues.push('invalid-stock-comparator')
  }
  if (metrics.revisionChanges?.length) metrics.issues.push('revision-changed-fixed-content')
  return result(metrics.issues.length ? 'motion-quality' : 'pass', metrics)
}
