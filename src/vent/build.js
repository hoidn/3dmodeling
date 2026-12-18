import {
  AnimationClip,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  QuaternionKeyframeTrack,
  Scene,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'

const ringSize = 24
const armRadius = 0.008
const toMetres = (millimetres) => millimetres / 1000

// GLTFExporter uses FileReader for its embedded binary buffer in browsers.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
}

function roundedBox(size, center, radius = 0.008) {
  const geometry = new RoundedBoxGeometry(...size, 2, radius)
  geometry.translate(...center)
  return geometry
}

function lathe(profile, { x = 0, y = 0, z = 0, alongX = false, segments = 32, closed = false } = {}) {
  const positions = []
  const rows = profile.map(([radius, height]) => {
    if (radius === 0) {
      const index = positions.length / 3
      positions.push(0, height, 0)
      return [index]
    }
    const row = []
    for (let i = 0; i < segments; i++) {
      const angle = 2 * Math.PI * i / segments
      row.push(positions.length / 3)
      positions.push(radius * Math.cos(angle), height, radius * Math.sin(angle))
    }
    return row
  })
  const indices = []
  const rowCount = closed ? rows.length : rows.length - 1
  for (let row = 0; row < rowCount; row++) {
    const [lower, upper] = [rows[row], rows[(row + 1) % rows.length]]
    if (lower.length === 1 && upper.length === 1) throw new RangeError('lathe profile has adjacent axis points')
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments
      if (lower.length === 1) indices.push(lower[0], upper[i], upper[next])
      else if (upper.length === 1) indices.push(lower[i], upper[0], lower[next])
      else {
        const a = lower[i]
        const b = lower[next]
        const c = upper[i]
        const d = upper[next]
        indices.push(a, c, b, b, c, d)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  if (alongX) geometry.rotateZ(-Math.PI / 2)
  geometry.translate(x, y, z)
  return geometry
}

function indexed(geometry) {
  geometry.deleteAttribute('uv')
  return geometry.index ? geometry : mergeVertices(geometry)
}

function join(geometries, name, color, finish) {
  const geometry = mergeGeometries(geometries.map(indexed), false)
  if (!geometry) throw new Error(`cannot combine ${name} geometry`)
  const positions = geometry.attributes.position
  const wear = new Float32Array(positions.count * 3)
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i)
    const y = positions.getY(i)
    const z = positions.getZ(i)
    const value = 0.94 + 0.06 * (0.5 + 0.5 * Math.sin(131 * x + 197 * y + 157 * z))
    wear.set([value, value, value], i * 3)
  }
  geometry.setAttribute('color', new BufferAttribute(wear, 3))
  return new Mesh(geometry, new MeshStandardMaterial({
    color,
    vertexColors: true,
    roughness: finish.roughness,
    metalness: finish.metalness,
  }))
}

function addPart(parent, name, geometries, color, finish = { roughness: 0.34, metalness: 0.68 }) {
  const mesh = join(geometries, name, color, finish)
  mesh.name = name
  parent.add(mesh)
  return mesh
}

function tubePoints(station) {
  const [s, h, degrees] = station
  const angle = degrees * Math.PI / 180
  const normalY = Math.cos(angle)
  const normalZ = Math.sin(angle)
  const center = [0.645, toMetres(h), -toMetres(s)]
  return Array.from({ length: ringSize }, (_, i) => {
    const phi = 2 * Math.PI * i / ringSize
    return [
      center[0] + armRadius * Math.cos(phi),
      center[1] + armRadius * Math.sin(phi) * normalY,
      center[2] + armRadius * Math.sin(phi) * normalZ,
    ]
  })
}

function connectRings(indices, first, second, count) {
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    const a = first + i
    const b = first + next
    const c = second + i
    const d = second + next
    indices.push(a, c, b, b, c, d)
  }
}

function finiteStationAt(stations, i) {
  const point = stations[i]
  return Object.hasOwn(stations, i) && Array.isArray(point) && point.length === 3
    && Object.hasOwn(point, 0) && Number.isFinite(point[0])
    && Object.hasOwn(point, 1) && Number.isFinite(point[1])
    && Object.hasOwn(point, 2) && Number.isFinite(point[2])
}

function checkArmStations(stations) {
  if (!Array.isArray(stations) || stations.length < 2) throw new TypeError('arm stations must be finite [s, h, tangentDegrees] triples')
  for (let i = 0; i < stations.length; i++) {
    if (!finiteStationAt(stations, i)) {
      throw new TypeError('arm stations must be finite [s, h, tangentDegrees] triples')
    }
  }
  if (stations[0][0] !== 0 || stations[0][1] !== 0
      || stations.at(-1)[0] !== 320 || stations.at(-1)[1] !== 0
      || stations.some((point, i) => i > 0 && point[0] <= stations[i - 1][0])) {
    throw new RangeError('arm stations must increase from the hub to the grip')
  }
}

function armGeometry(stations) {
  checkArmStations(stations)
  const positions = []
  const indices = []
  for (const station of stations) positions.push(...tubePoints(station).flat())
  for (let i = 0; i < stations.length - 1; i++) {
    connectRings(indices, i * ringSize, (i + 1) * ringSize, ringSize)
  }
  const startCenter = positions.length / 3
  positions.push(0.645, 0, 0)
  const endCenter = positions.length / 3
  positions.push(0.645, 0, -0.32)
  const last = (stations.length - 1) * ringSize
  for (let i = 0; i < ringSize; i++) {
    const next = (i + 1) % ringSize
    indices.push(startCenter, i, next)
    indices.push(endCenter, last + next, last + i)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function makeVent(stations) {
  const vent = new Group()
  vent.name = 'Vent'

  const green = 0x21483c
  addPart(vent, 'Frame', [
    roundedBox([1.2, 0.10, 0.05], [0, -0.07, 0.025], 0.016),
    roundedBox([1.2, 0.10, 0.05], [0, -0.07, -0.825], 0.016),
    roundedBox([0.05, 0.10, 0.80], [-0.575, -0.07, -0.4], 0.014),
    roundedBox([0.05, 0.10, 0.80], [0.575, -0.07, -0.4], 0.014),
    roundedBox([0.06, 0.02, 0.05], [-0.42, -0.028, -0.8], 0.007),
    roundedBox([0.06, 0.02, 0.05], [0.42, -0.028, -0.8], 0.007),
  ], green)

  for (const [name, x] of [['BearingL', -0.57], ['BearingR', 0.57]]) {
    const ring = lathe([
      [0.019, -0.04], [0.028, -0.04], [0.034, -0.034], [0.034, -0.025],
      [0.031, -0.019], [0.031, 0.019], [0.034, 0.025], [0.034, 0.034],
      [0.028, 0.04], [0.019, 0.04],
    ], { alongX: true, segments: 24, closed: true })
    const bearing = addPart(vent, name, [
      ring,
      roundedBox([0.07, 0.025, 0.085], [0, -0.042, -0.004], 0.008),
      roundedBox([0.055, 0.04, 0.045], [0, -0.022, -0.047], 0.008),
    ], 0x986b3c)
    bearing.position.x = x
  }

  const shaft = new Group()
  shaft.name = 'Shaft'
  vent.add(shaft)

  const axle = lathe([
    [0, -0.625], [0.014, -0.625], [0.014, -0.62], [0.014, -0.58],
    [0.018, -0.575], [0.018, -0.555], [0.014, -0.55], [0.014, 0.55],
    [0.018, 0.555], [0.018, 0.575], [0.014, 0.58], [0.014, 0.62],
    [0.014, 0.625],
  ], { alongX: true, segments: 24 })
  addPart(shaft, 'Axle', [axle], 0x61645d)

  const sashParts = []
  for (const x of [-0.475, 0.475]) {
    sashParts.push(roundedBox([0.06, 0.04, 0.77], [x, 0.03, -0.38], 0.012))
  }
  sashParts.push(
    roundedBox([0.99, 0.038, 0.06], [0, 0.03, 0], 0.012),
    roundedBox([0.99, 0.038, 0.06], [0, 0.03, -0.765], 0.012),
    roundedBox([0.018, 0.012, 0.08], [-0.475, 0.055, -0.08], 0.004),
    roundedBox([0.018, 0.012, 0.08], [0.475, 0.055, -0.08], 0.004),
    roundedBox([0.012, 0.012, 0.73], [0, 0.043, -0.385], 0.004),
  )
  addPart(shaft, 'Sash', sashParts, green)

  const glassGeometry = indexed(new RoundedBoxGeometry(0.90, 0.014, 0.72, 1, 0.003))
  const glass = new Mesh(glassGeometry,
    new MeshStandardMaterial({ color: 0xa9d6cb, roughness: 0.16, metalness: 0.05, transparent: true, opacity: 0.42 }))
  glass.name = 'Glass'
  glass.position.set(0, 0.03, -0.385)
  shaft.add(glass)

  addPart(shaft, 'Rail', [
    roundedBox([1.04, 0.036, 0.052], [0, 0, -0.8], 0.012),
  ], 0x303d36)

  const hubProfile = [
    [0, -0.065], [0.025, -0.065], [0.032, -0.061], [0.036, -0.054],
    [0.036, -0.046], [0.029, -0.039], [0.025, -0.03], [0.025, 0.03],
    [0.029, 0.039], [0.036, 0.046], [0.036, 0.054], [0.032, 0.061],
    [0.025, 0.065], [0, 0.065],
  ]
  addPart(shaft, 'Hub', [
    lathe(hubProfile, { x: 0.69, alongX: true, segments: 32 }),
  ], 0x9d713f)

  addPart(shaft, 'Arm', [armGeometry(stations)], 0x323a35)

  const gripProfile = [
    [0, -0.065], [0.014, -0.065], [0.014, -0.061], [0.014, -0.053],
    [0.011, -0.049], [0.014, -0.045], [0.018, -0.032], [0.019, 0],
    [0.018, 0.032], [0.014, 0.045], [0.011, 0.049], [0.014, 0.053],
    [0.014, 0.061], [0.014, 0.065], [0, 0.065],
  ]
  addPart(shaft, 'Grip', [
    lathe(gripProfile, { x: 0.69, z: -0.32, alongX: true, segments: 32 }),
  ], 0x553720, { roughness: 0.42, metalness: 0.08 })

  return vent
}

export async function buildVent(stations = [[0, 0, 0], [320, 0, 0]]) {
  const scene = new Scene()
  scene.add(makeVent(stations))
  const angle = Math.sin(Math.PI / 12)
  const cosine = Math.cos(Math.PI / 12)
  const track = new QuaternionKeyframeTrack('Shaft.quaternion', [0, 1, 2], [0, 0, 0, 1, angle, 0, 0, cosine, 0, 0, 0, 1])
  const bytes = await new GLTFExporter().parseAsync(scene, {
    binary: true,
    trs: true,
    animations: [new AnimationClip('Vent opening', 2, [track])],
  })
  return new Uint8Array(bytes)
}
