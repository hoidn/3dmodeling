const sizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const shapes = { SCALAR: [1, 1], VEC2: [1, 2], VEC3: [1, 3], VEC4: [1, 4], MAT2: [2, 2], MAT3: [3, 3], MAT4: [4, 4] }
const resourceExtensions = new Set([
  'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_draco_mesh_compression',
  'EXT_texture_webp', 'MSFT_texture_dds', 'KHR_texture_basisu',
])

function reject(message) {
  throw new Error('Unsafe or unreadable vent GLB. ' + message)
}

export function reference(array, index, label) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= array.length) reject('Invalid ' + label + ' reference')
  return array[index]
}

export function list(value = [], label) {
  if (!Array.isArray(value)) reject('Expected an array of ' + label)
  return value
}

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('Expected a JSON object')
  return value
}

function offset(value) {
  if (!Number.isSafeInteger(value) || value < 0) reject('Invalid byte offset, length or stride')
  return value
}

function embeddedBinLength(word, jsonEnd, fileLength) {
  const binLength = word(jsonEnd)
  if (binLength % 4 || jsonEnd + 8 + binLength !== fileLength || word(jsonEnd + 4) !== 0x004e4942) {
    reject('Invalid embedded BIN chunk')
  }
  return binLength
}

function chunks(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 28 || bytes.length > 16 * 1024 * 1024) {
    reject('Expected GLB bytes within the 16 MiB file limit')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (index) => view.getUint32(index, true)
  if (word(0) !== 0x46546c67 || word(4) !== 2 || word(8) !== bytes.length) reject('Invalid GLB 2 header')
  const jsonEnd = 20 + word(12)
  if (jsonEnd % 4 || jsonEnd + 8 > bytes.length || word(16) !== 0x4e4f534a) reject('Invalid JSON chunk')
  const binLength = embeddedBinLength(word, jsonEnd, bytes.length)
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, jsonEnd))
  return { document: object(JSON.parse(json)), data: new DataView(bytes.buffer, bytes.byteOffset + jsonEnd + 8, binLength) }
}

function hasExtensions(key, value) {
  if (key !== 'extensions' && key !== 'extensionsUsed' && key !== 'extensionsRequired') return false
  const names = key === 'extensions' ? Object.keys(object(value)) : list(value, 'extension names')
  if (names.some((name) => resourceExtensions.has(name))) reject('Resource-bearing extension')
  return names.length > 0
}

function scanJSON(document) {
  const pending = [[document, 0]]
  let extensions = false
  while (pending.length) {
    const [value, depth] = pending.pop()
    if (typeof value === 'number' && !Number.isFinite(value)) reject('Nonfinite JSON number')
    if (!value || typeof value !== 'object') continue
    if (depth > 64) reject('JSON exceeds 64 levels')
    for (const [key, child] of Object.entries(value)) {
      if (key === 'uri' || key === '__proto__') reject('Forbidden JSON property ' + key)
      if (hasExtensions(key, child)) extensions = true
      pending.push([child, depth + 1])
    }
  }
  return extensions
}

function bufferViews(document, data) {
  const buffers = list(document.buffers, 'buffers')
  if (buffers.length !== 1) reject('Expected one embedded buffer')
  const length = offset(object(buffers[0]).byteLength)
  if (length > data.byteLength || data.byteLength - length > 3) reject('BIN length does not match the declared buffer')
  return list(document.bufferViews, 'buffer views').map((value) => {
    const { buffer, byteOffset = 0, byteLength, byteStride } = object(value)
    if (buffer !== 0 || offset(byteOffset) + offset(byteLength) > length) reject('Buffer view exceeds the embedded buffer')
    if (byteStride !== undefined && (offset(byteStride) < 4 || byteStride > 252 || byteStride % 4)) reject('Invalid byte stride')
    return { byteOffset, byteLength, byteStride }
  })
}

function accessorShape(componentType, type, count) {
  const width = sizes[componentType]
  const [columns, rows] = shapes[type] ?? []
  if (!width || !rows || !Number.isSafeInteger(count) || count < 1) reject('Invalid accessor type or count')
  return { width, columns, rows }
}

function reader(data, view, entry, tightlyPacked = false) {
  const { componentType, type, count, byteOffset = 0 } = entry
  const { width, columns, rows } = accessorShape(componentType, type, count)
  const column = columns === 1 ? rows * width : Math.ceil(rows * width / 4) * 4
  const stride = tightlyPacked ? columns * column : view.byteStride ?? columns * column
  const start = view.byteOffset + offset(byteOffset)
  const end = byteOffset + (count - 1) * stride + (columns - 1) * column + rows * width
  if (start % width || byteOffset % width || stride < columns * column || end > view.byteLength) {
    reject('Accessor range or alignment is invalid')
  }
  const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16',
    5125: 'getUint32', 5126: 'getFloat32' }[componentType]
  return (index, component = 0) =>
    data[get](start + index * stride + Math.floor(component / rows) * column + component % rows * width, true)
}

function finiteValues(entry, get) {
  if (entry.componentType !== 5126) return
  const [columns, rows] = shapes[entry.type]
  for (let i = 0; i < entry.count; i++) for (let j = 0; j < columns * rows; j++) {
    if (!Number.isFinite(get(i, j))) reject('Nonfinite accessor component')
  }
}

function checkSparse(entry, views, data) {
  const { count, indices, values } = object(entry.sparse)
  const { componentType } = object(indices)
  if (![5121, 5123, 5125].includes(componentType) || count > entry.count) reject('Invalid sparse accessor')
  const index = reader(data, reference(views, indices.bufferView, 'sparse index view'),
    { ...indices, count, type: 'SCALAR' }, true)
  const rows = new Map()
  let previous = -1
  for (let i = 0; i < count; i++) {
    const current = index(i)
    if (current <= previous || current >= entry.count) reject('Invalid sparse accessor index')
    rows.set(current, i)
    previous = current
  }
  const replacement = { ...entry, count, byteOffset: object(values).byteOffset }
  const get = reader(data, reference(views, values.bufferView, 'sparse value view'), replacement, true)
  finiteValues(replacement, get)
  return { rows, get }
}

function accessors(document, views, data) {
  let elements = 0
  return list(document.accessors, 'accessors').map((value) => {
    const entry = object(value)
    elements += offset(entry.count)
    if (elements > 1000000) reject('Exceeds one million declared accessor elements')
    const sparse = entry.sparse === undefined ? null : checkSparse(entry, views, data)
    const read = entry.bufferView === undefined && sparse ? () => 0 :
      reader(data, reference(views, entry.bufferView, 'accessor buffer view'), entry)
    finiteValues(entry, read)
    const get = sparse ? (i, j) => sparse.rows.has(i) ? sparse.get(sparse.rows.get(i), j) : read(i, j) : read
    return { entry, get }
  })
}

function checkIndices(primitive, accessors) {
  const fields = object(primitive.attributes)
  for (const index of Object.values(fields)) reference(accessors, index, 'vertex accessor')
  if (primitive.indices === undefined) return
  const { entry, get } = reference(accessors, primitive.indices, 'index accessor')
  const positions = reference(accessors, fields.POSITION, 'position accessor').entry
  if (entry.type !== 'SCALAR' || ![5121, 5123, 5125].includes(entry.componentType)) reject('Invalid index encoding')
  for (let i = 0; i < entry.count; i++) if (get(i) >= positions.count) reject('Index outside POSITION array')
}

function checkTransforms(node) {
  for (const [key, size] of [['matrix', 16], ['translation', 3], ['rotation', 4], ['scale', 3]]) {
    if (node[key] !== undefined && (list(node[key], key).length !== size || !node[key].every(Number.isFinite))) {
      reject('Invalid node ' + key + ' transform')
    }
  }
}

export function readVentGLB(bytes) {
  const { document, data } = chunks(bytes)
  const extensions = scanJSON(document)
  const views = bufferViews(document, data)
  const handles = accessors(document, views, data)
  for (const image of list(document.images, 'images')) {
    reference(views, object(image).bufferView, 'embedded image buffer view')
  }
  for (const mesh of list(document.meshes, 'meshes')) {
    for (const primitive of list(object(mesh).primitives, 'primitives')) checkIndices(object(primitive), handles)
  }
  for (const node of list(document.nodes, 'nodes')) checkTransforms(object(node))
  return { document, handles, extensions }
}
