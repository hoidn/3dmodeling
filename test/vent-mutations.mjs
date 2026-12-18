import assert from 'node:assert/strict'

const types = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }

export function mutateGLB(bytes, edit) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const jsonLength = data.getUint32(12, true)
  const document = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)))
  const original = bytes.slice(28 + jsonLength)
  const changed = new Map()

  const node = (name) => document.nodes.find((entry) => entry.name === name)
  const primitive = (name) => document.meshes[node(name).mesh].primitives[0]
  const read = (index) => {
    const { bufferView, byteOffset = 0, componentType, count, type } = document.accessors[index]
    const View = types[componentType]
    const size = type === 'SCALAR' ? 1 : Number(type.at(-1))
    const { byteOffset: offset = 0, byteStride } = document.bufferViews[bufferView]
    assert.ok(byteStride === undefined || byteStride === size * View.BYTES_PER_ELEMENT)
    return Array.from(new View(original.buffer, original.byteOffset + offset + byteOffset, size * count))
  }
  const write = (index, values) => {
    const entry = document.accessors[index]
    const size = entry.type === 'SCALAR' ? 1 : Number(entry.type.at(-1))
    entry.count = values.length / size
    for (const [key, initial, select] of [['min', Infinity, Math.min], ['max', -Infinity, Math.max]]) {
      if (!Object.hasOwn(entry, key) || values.some((value) => !Number.isFinite(value))) continue
      entry[key] = Array(size).fill(initial)
      values.forEach((value, i) => { entry[key][i % size] = select(entry[key][i % size], value) })
    }
    changed.set(index, new Uint8Array(types[entry.componentType].from(values).buffer))
  }
  const positions = (name, editPositions) => {
    const index = primitive(name).attributes.POSITION
    const values = read(index)
    editPositions(values)
    write(index, values)
  }
  edit({ document, node, primitive, read, write, positions })

  let binLength = original.length
  const patches = []
  for (const [index, patch] of changed) {
    const accessor = document.accessors[index]
    accessor.bufferView = document.bufferViews.length
    delete accessor.byteOffset
    document.bufferViews.push({ buffer: 0, byteOffset: binLength, byteLength: patch.length })
    patches.push([binLength, patch])
    binLength += (patch.length + 3) & ~3
  }
  if (changed.size) document.buffers[0].byteLength = binLength
  const json = new TextEncoder().encode(JSON.stringify(document))
  const padded = (json.length + 3) & ~3
  const result = new Uint8Array(28 + padded + binLength)
  const view = new DataView(result.buffer)
  for (const [offset, word] of [[0, 0x46546c67], [4, 2], [8, result.length], [12, padded],
    [16, 0x4e4f534a], [20 + padded, binLength], [24 + padded, 0x004e4942]]) view.setUint32(offset, word, true)
  result.fill(32, 20, 20 + padded)
  result.set(json, 20)
  result.set(original, 28 + padded)
  for (const [offset, patch] of patches) result.set(patch, 28 + padded + offset)
  return result
}

export function shiftPart(bytes, name, translation) {
  return mutateGLB(bytes, ({ positions }) => positions(name, (values) => {
    values.forEach((value, i) => { values[i] = Math.fround(value + translation[i % 3]) })
  }))
}

export function removeWitness(bytes, name) {
  return mutateGLB(bytes, ({ document, node }) => {
    const index = document.nodes.indexOf(node(name))
    for (const entry of document.nodes) if (entry.children?.includes(index)) {
      entry.children = entry.children.filter((child) => child !== index)
    }
  })
}

export function overBudget(bytes) {
  return mutateGLB(bytes, ({ document, primitive, read, write }) => {
    const frame = primitive('Frame')
    const indices = read(frame.indices)
    const attributes = Object.values(frame.attributes).map((index) => [index, read(index)])
    const count = document.meshes.reduce((sum, mesh) =>
      sum + document.accessors[mesh.primitives[0].indices].count / 3, 0)
    let vertex = attributes[0][1].length / 3
    for (let i = 0; i < (15001 - count + 1) / 2; i++) {
      const [a, b, c] = indices.slice(i * 3, i * 3 + 3)
      const splitEdge = (15001 - count) % 2 && i === 0
      for (const [index, values] of attributes) {
        const midpoint = [0, 1, 2].map((axis) => {
          const sum = values[a * 3 + axis] + values[b * 3 + axis]
          return splitEdge ? sum / 2 : (sum + values[c * 3 + axis]) / 3
        })
        if (index === frame.attributes.NORMAL) {
          const length = Math.hypot(...midpoint)
          midpoint.forEach((value, axis) => { midpoint[axis] = value / length })
        }
        values.push(...midpoint.map(Math.fround))
      }
      indices.splice(i * 3, 3, a, vertex, c)
      if (!splitEdge) indices.push(a, b, vertex)
      indices.push(vertex, b, c)
      vertex++
    }
    write(frame.indices, indices)
    for (const [index, values] of attributes) write(index, values)
  })
}
