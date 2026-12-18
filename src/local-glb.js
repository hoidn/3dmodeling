import { validateBytes } from 'gltf-validator'
import { LoadingManager, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { worldGeometry } from './paths.js'

const MiB = 1024 ** 2
// Per export: 4 MiB of file bytes, 8 MiB of declared view bytes (including aliases), and
// 500,000 declared accessor elements. Both declared and scene-expanded geometry stay
// within 60,000 POSITION vertices and 20,000 triangles. Hierarchies allow 1,024 nodes
// and 64 levels, and world coordinates must lie within ±1,000 m.
const limits = { fileBytes: 4 * MiB, viewBytes: 8 * MiB, accessorCount: 500000,
  positions: 60000, triangles: 20000, nodes: 1024, depth: 64, worldMetres: 1000 }
const componentBytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const elements = { SCALAR: [1, 1], VEC2: [1, 2], VEC3: [1, 3], VEC4: [1, 4],
  MAT2: [2, 2], MAT3: [3, 3], MAT4: [4, 4] }

function reject(reason) {
  throw new Error(reason + '. Re-export one static, self-contained, triangulated GLB in metres.')
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('Invalid ' + label)
  return value
}

function array(value = [], label) {
  if (!Array.isArray(value)) reject('Invalid ' + label)
  return value
}

function integer(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum
}

function reference(items, index, label) {
  if (!integer(index) || index >= items.length) reject('Invalid ' + label + ' reference')
  return items[index]
}

function readChunk(view, start, type, label) {
  if (start + 8 > view.byteLength) reject('Missing ' + label + ' chunk')
  const length = view.getUint32(start, true)
  const end = start + 8 + length
  if (!length || length % 4 || end > view.byteLength || view.getUint32(start + 4, true) !== type) {
    reject('Invalid ' + label + ' chunk')
  }
  return end
}

function readDocument(bytes) {
  const view = new DataView(bytes.buffer)
  if (bytes.length < 12 || view.getUint32(0, true) !== 0x46546c67 ||
      view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.length) {
    reject('Invalid GLB 2 header or file length')
  }
  const jsonEnd = readChunk(view, 12, 0x4E4F534A, 'JSON')
  const binEnd = readChunk(view, jsonEnd, 0x004E4942, 'BIN')
  if (binEnd !== bytes.length) reject('Unexpected bytes after the embedded BIN chunk')
  let document
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, jsonEnd)))
  } catch {
    reject('Invalid GLB JSON')
  }
  return { document: record(document, 'GLB JSON document'), binLength: binEnd - jsonEnd - 8 }
}

function checkFeatures(value, depth = 0, metadata = false) {
  if (!value || typeof value !== 'object') return
  if (depth > limits.depth) reject('GLB JSON nesting exceeds 64 levels')
  for (const key of Object.keys(value)) {
    if (!metadata) {
      if (key === 'extensions' || key === 'extensionsUsed' || key === 'extensionsRequired') {
        reject('glTF extensions are unsupported')
      }
      if (key === 'uri') reject('External and data URIs are unsupported')
    }
    checkFeatures(value[key], depth + 1, metadata || key === 'extras')
  }
}

function checkViews(document, binLength) {
  const buffers = array(document.buffers, 'buffers')
  if (buffers.length !== 1) reject('Expected one embedded BIN buffer')
  const { byteLength } = record(buffers[0], 'buffer')
  if (!integer(byteLength, 1) || byteLength > binLength || binLength - byteLength > 3) {
    reject('Declared buffer byte length does not match the embedded BIN chunk')
  }
  const views = array(document.bufferViews, 'buffer views')
  let sum = 0
  for (const view of views) {
    const { buffer, byteOffset = 0, byteLength: length } = record(view, 'buffer view')
    if (buffer !== 0 || !integer(byteOffset) || !integer(length, 1) || byteOffset + length > byteLength) {
      reject('Buffer view range exceeds the embedded buffer or is invalid')
    }
    sum += length
    if (sum > limits.viewBytes) reject('Exceeds 8 MiB of declared buffer view bytes')
  }
  return views
}

function checkAccessorRange(accessor, view) {
  const { componentType, type, count, byteOffset = 0 } = accessor
  if (!integer(componentType) || !Object.hasOwn(componentBytes, componentType) ||
      typeof type !== 'string' || !Object.hasOwn(elements, type) || !integer(byteOffset)) {
    reject('Invalid accessor layout')
  }
  const [columns, rows] = elements[type]
  const columnBytes = rows * componentBytes[componentType]
  const columnStride = columns > 1 ? Math.ceil(columnBytes / 4) * 4 : columnBytes
  const packedStride = columns * columnStride
  const stride = view.byteStride === undefined ? packedStride : view.byteStride
  const lastElementBytes = (columns - 1) * columnStride + columnBytes
  if (!integer(stride, packedStride) || byteOffset + (count - 1) * stride + lastElementBytes > view.byteLength) {
    reject('Accessor range exceeds its buffer view or has an invalid stride')
  }
}

function checkAccessors(document, views) {
  const accessors = array(document.accessors, 'accessors')
  let sum = 0
  for (const accessor of accessors) {
    const { count, bufferView, sparse } = record(accessor, 'accessor')
    if (sparse !== undefined) reject('Sparse accessors are unsupported')
    if (bufferView === undefined) reject('A buffer-backed accessor is required')
    if (!integer(count, 1)) reject('Invalid accessor count')
    sum += count
    if (sum > limits.accessorCount) reject('Exceeds 500,000 declared accessor elements')
    checkAccessorRange(accessor, reference(views, bufferView, 'accessor buffer view'))
  }
  return accessors
}

function addCounts(total, counts) {
  total.positions += counts.positions
  total.triangles += counts.triangles
  if (total.positions > limits.positions) reject('Exceeds 60,000 POSITION vertices')
  if (total.triangles > limits.triangles) reject('Exceeds 20,000 triangles')
}

function countMesh(mesh, accessors) {
  const { primitives, weights } = record(mesh, 'mesh')
  if (weights !== undefined) reject('Morph weights are unsupported')
  const counts = { positions: 0, triangles: 0 }
  for (const primitive of array(primitives, 'mesh primitives')) {
    const { mode = 4, targets, attributes, indices } = record(primitive, 'primitive')
    if (mode !== 4) reject('Only triangle primitives are supported')
    if (targets !== undefined) reject('Morph targets are unsupported')
    const positions = reference(accessors, record(attributes, 'primitive attributes').POSITION, 'POSITION accessor')
    const count = indices === undefined ? positions.count : reference(accessors, indices, 'index accessor').count
    if (count % 3) reject('Triangle index or vertex count must be a multiple of three')
    addCounts(counts, { positions: positions.count, triangles: count / 3 })
  }
  return counts
}

function checkNode(node) {
  record(node, 'node')
  if (node.skin !== undefined) reject('Skins are unsupported')
  if (node.weights !== undefined) reject('Morph weights are unsupported')
  for (const [field, size] of [['matrix', 16], ['rotation', 4], ['translation', 3], ['scale', 3]]) {
    const value = node[field]
    if (value !== undefined && (!Array.isArray(value) || value.length !== size || !value.every(Number.isFinite))) {
      reject('Expected finite node ' + field + ' transform')
    }
  }
}

function checkGraph(document, nodes, meshes) {
  const scenes = array(document.scenes, 'scenes')
  if (scenes.length !== 1) reject('Expected one static scene')
  const roots = array(record(scenes[0], 'scene').nodes, 'scene roots')
  const edges = new Set()
  const link = (index) => {
    reference(nodes, index, 'node')
    if (edges.has(index)) reject('Repeated node reference or cycle')
    edges.add(index)
  }
  roots.forEach(link)
  for (const node of nodes) {
    checkNode(node)
    array(node.children, 'node children').forEach(link)
    if (node.mesh !== undefined) reference(meshes, node.mesh, 'mesh')
  }

  const totals = { positions: 0, triangles: 0 }
  let visited = 0
  const visit = (index, depth, inScene) => {
    if (depth > limits.depth) reject('Node depth exceeds 64 levels')
    visited++
    const { mesh, children = [] } = nodes[index]
    if (inScene && mesh !== undefined) addCounts(totals, meshes[mesh])
    children.forEach((child) => visit(child, depth + 1, inScene))
  }
  roots.forEach((root) => visit(root, 1, true))
  nodes.forEach((_, index) => {
    if (!edges.has(index)) visit(index, 1, false)
  })
  if (visited !== nodes.length) reject('Node hierarchy contains a cycle')
  if (!totals.triangles) reject('Scene contains no triangles')
}

function preflight(bytes) {
  const { document, binLength } = readDocument(bytes)
  for (const feature of ['images', 'textures', 'animations', 'skins']) {
    if (Object.hasOwn(document, feature)) reject('Unsupported ' + feature)
  }
  const nodes = array(document.nodes, 'nodes')
  if (nodes.length > limits.nodes) reject('Exceeds 1,024 nodes')
  checkFeatures(document)
  const accessors = checkAccessors(document, checkViews(document, binLength))
  // The validator also sees declared meshes outside the selected scene.
  const declared = { positions: 0, triangles: 0 }
  const meshes = array(document.meshes, 'meshes').map((mesh) => {
    const counts = countMesh(mesh, accessors)
    addCounts(declared, counts)
    return counts
  })
  checkGraph(document, nodes, meshes)
}

function stripExtras(value) {
  if (!value || typeof value !== 'object') return
  delete value.extras
  Object.values(value).forEach(stripExtras)
}

function rebaseStridedPositions({ accessors, bufferViews, meshes }) {
  const positionBytes = 3 * Float32Array.BYTES_PER_ELEMENT
  for (const { primitives } of meshes) {
    for (const { attributes } of primitives) {
      const accessor = accessors[attributes.POSITION]
      const { byteOffset = 0, count } = accessor
      const view = bufferViews[accessor.bufferView]
      const { byteStride } = view
      if (!byteStride || byteStride === positionBytes ||
          byteOffset % byteStride + positionBytes <= byteStride) continue

      // Three.js ends its typed array at a stride boundary even when POSITION crosses it.
      accessor.bufferView = bufferViews.length
      accessor.byteOffset = 0
      bufferViews.push({
        ...view,
        byteOffset: (view.byteOffset ?? 0) + byteOffset,
        byteLength: (count - 1) * byteStride + positionBytes,
      })
    }
  }
}

function extractTriangles(scene) {
  scene.updateMatrixWorld(true)
  const point = new Vector3()
  scene.traverse((node) => {
    if (!node.isMesh) return
    const position = node.geometry.getAttribute('position')
    for (let index = 0; index < position.count; index++) {
      point.fromBufferAttribute(position, index).applyMatrix4(node.matrixWorld)
      if (![point.x, point.y, point.z].every((coordinate) => Math.abs(coordinate) <= limits.worldMetres)) {
        reject('World coordinates must be finite and within ±1,000 m')
      }
    }
  })
  const { triangles } = worldGeometry(scene)
  if (!triangles.length) reject('Scene contains no triangles')
  return triangles
}

export async function readWall(file) {
  const { name, size } = file
  if (size > limits.fileBytes) reject('File exceeds 4 MiB')
  if (!integer(size, 1)) reject('Invalid or empty file')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length !== size) reject('File size changed while reading')
  preflight(bytes)

  const { issues } = await validateBytes(bytes, { format: 'glb', maxIssues: 100, writeTimestamp: false })
  if (issues.truncated) reject('GLB validation was truncated after 100 issues')
  if (issues.numErrors) {
    const { code, message } = issues.messages.find(({ severity }) => severity === 0)
    reject(`GLB validation failed (${code}): ${message}`)
  }
  const manager = new LoadingManager().setURLModifier(() => reject('External and data URIs are unsupported'))
  const loader = new GLTFLoader(manager)
  loader.register((parser) => ({
    name: 'doorwayGeometryOnly',
    beforeRoot() {
      // Shared mesh clones deep-copy userData, so drop extras before the loader builds them.
      stripExtras(parser.json)
      rebaseStridedPositions(parser.json)
    },
    loadBufferView(index) {
      const { byteLength, byteStride } = parser.json.bufferViews[index]
      const remainder = byteStride && byteLength % byteStride
      if (!remainder) return null
      // Three.js reads the full final stride even when a validated GLB omits trailing padding.
      return parser.loadBufferView(index).then((buffer) => {
        const padded = new Uint8Array(byteLength + byteStride - remainder)
        padded.set(new Uint8Array(buffer))
        return padded.buffer
      })
    },
  }))
  const { scene } = await loader.parseAsync(bytes.buffer, '')
  const triangles = extractTriangles(scene)
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return { triangles, name, sha256 }
}
