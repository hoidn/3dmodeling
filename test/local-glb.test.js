import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { validateBytes } from 'gltf-validator'
import { Mesh } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { readWall } from '../src/local-glb.js'
import { glbFile, makeWallScene } from './wall.mjs'

const MiB = 1024 ** 2

function fixture({ positions = 3, indices = 3, extraBytes = 0 } = {}) {
  const binary = Buffer.alloc(positions * 12 + (indices ?? 0) * 2 + extraBytes)
  binary.writeFloatLE(1, 12)
  binary.writeFloatLE(1, 28)
  const position = { bufferView: 0, componentType: 5126, count: positions, type: 'VEC3',
    min: [0, 0, 0], max: [1, 1, 0] }
  const primitive = { attributes: { POSITION: 0 } }
  const document = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [primitive] }],
    buffers: [{ byteLength: binary.length }],
    bufferViews: [{ buffer: 0, byteLength: positions * 12 }],
    accessors: [position],
  }
  if (indices !== null) {
    for (let i = 0; i < indices; i++) binary.writeUInt16LE(i % 3, positions * 12 + i * 2)
    primitive.indices = 1
    document.bufferViews.push({ buffer: 0, byteOffset: positions * 12, byteLength: indices * 2 })
    document.accessors.push({ bufferView: 1, componentType: 5123, count: indices, type: 'SCALAR' })
  }
  return { binary, document }
}

function changed(mutate, options) {
  const { binary, document } = fixture(options)
  mutate(document, binary)
  return glbFile(document, binary)
}

test('reads indexed and unindexed world triangles and hashes the exact source bytes', async () => {
  for (const indices of [3, null]) {
    const { binary, document } = fixture({ indices })
    document.nodes[0].scale = [2, 3, 1]
    document.nodes[0].extras = { uri: 'artist annotation', extensions: 'artist annotation' }
    document.nodes.push({ children: [0], translation: [5, -3, 2] })
    document.scenes[0].nodes = [1]
    const file = glbFile(document, binary, '</script><svg onload=example>.glb')
    const wall = await readWall(file)
    assert.deepEqual(Object.keys(wall).sort(), ['name', 'sha256', 'triangles'])
    assert.equal(wall.name, file.name)
    assert.equal(wall.sha256, createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'))
    assert.equal(wall.triangles.length, 1)
    const { a, b, c } = wall.triangles[0].triangle
    assert.deepEqual([a, b, c].map((point) => point.toArray()), [[5, -3, 2], [7, -3, 2], [5, 0, 2]])
  }
  const bytes = await new GLTFExporter().parseAsync(makeWallScene(), { binary: true })
  assert.equal((await readWall(new File([bytes], 'wall-with-normals-and-uvs.glb'))).triangles.length, 36)
})

test('reads a strided position view without final padding and hashes the original GLB', async () => {
  const { document } = fixture({ indices: null })
  const binary = Buffer.alloc(44)
  binary.writeFloatLE(1, 16)
  binary.writeFloatLE(1, 36)
  document.buffers[0].byteLength = binary.length
  Object.assign(document.bufferViews[0], { byteLength: binary.length, byteStride: 16 })
  const file = glbFile(document, binary)
  const original = Buffer.from(await file.arrayBuffer())
  const { issues } = await validateBytes(original, { format: 'glb' })
  assert.equal(issues.numErrors, 0)
  assert.equal(issues.numWarnings, 0)

  const { triangles, sha256 } = await readWall(file)
  assert.equal(triangles.length, 1)
  const { a, b, c } = triangles[0].triangle
  assert.deepEqual([a, b, c].map((point) => point.toArray()), [[0, 0, 0], [1, 0, 0], [0, 1, 0]])
  assert.equal(sha256, createHash('sha256').update(original).digest('hex'))
})

for (const byteOffset of [8, 24]) {
  test(`reads a position at offset ${byteOffset} across a stride boundary`, async () => {
    const { document } = fixture({ indices: null })
    const positions = [[1, 2, 3], [4, 2, 3], [1, 5, 6]]
    const byteStride = 16
    const viewOffset = 4
    const binary = Buffer.alloc(viewOffset + byteOffset + 2 * byteStride + 12)
    positions.forEach((point, i) => point.forEach((value, j) =>
      binary.writeFloatLE(value, viewOffset + byteOffset + i * byteStride + j * 4)))
    document.buffers[0].byteLength = binary.length
    Object.assign(document.bufferViews[0], {
      byteOffset: viewOffset, byteLength: binary.length - viewOffset, byteStride,
    })
    Object.assign(document.accessors[0], { byteOffset, min: [1, 2, 3], max: [4, 5, 6] })
    const file = glbFile(document, binary)
    const original = Buffer.from(await file.arrayBuffer())
    const { issues } = await validateBytes(original, { format: 'glb' })
    assert.equal(issues.numErrors, 0)
    assert.equal(issues.numWarnings, 0)

    const { triangles, sha256 } = await readWall(file)
    assert.equal(triangles.length, 1)
    const { a, b, c } = triangles[0].triangle
    assert.deepEqual([a, b, c].map((point) => point.toArray()), positions)
    assert.equal(sha256, createHash('sha256').update(original).digest('hex'))
  })
}

test('shared mesh copies drop extras while geometry and the source hash are preserved', async (t) => {
  const copiedExtras = []
  const copy = Mesh.prototype.copy
  t.mock.method(Mesh.prototype, 'copy', function (source, recursive) {
    copiedExtras.push(Object.hasOwn(source.userData, 'artist') || Object.hasOwn(source.geometry.userData, 'artist'))
    return copy.call(this, source, recursive)
  })
  const file = changed((gltf) => {
    const [mesh] = gltf.meshes
    mesh.extras = { artist: { note: 'Shared mesh metadata' } }
    mesh.primitives[0].extras = { artist: { note: 'Primitive metadata' } }
    gltf.nodes.push({ mesh: 0, translation: [2, 0, 0] })
    gltf.scenes[0].nodes.push(1)
  })
  const { triangles, sha256 } = await readWall(file)
  assert.ok(copiedExtras.length > 0, 'Expected the loader to clone the reused mesh')
  assert.ok(!copiedExtras.includes(true), 'GLB extras reached shared mesh copies')
  assert.deepEqual(triangles.map(({ triangle }) => triangle.a.x).sort(), [0, 2])
  assert.equal(sha256, createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'))
})

test('accepts a 4 MiB file and refuses an oversized selection before reading', async () => {
  const { document, binary } = fixture()
  // Keep the same declared payload length; use an ASCII metadata string to fill the JSON chunk.
  document.extras = { padding: '' }
  const withExtras = glbFile(document, binary)
  document.extras.padding = 'x'.repeat(4 * MiB - withExtras.size)
  const file = glbFile(document, binary)
  assert.equal(file.size, 4 * MiB)
  assert.equal((await readWall(file)).triangles.length, 1)
  await assert.rejects(readWall({
    name: 'oversized.glb', size: file.size + 1,
    arrayBuffer() { assert.fail('An oversized file entered the read path') },
  }), /4 MiB/)
})

test('checks header, chunk boundaries, JSON, and embedded byte ranges', async () => {
  const { document, binary } = fixture()
  const file = glbFile(document, binary)
  for (const [offset, value, message] of [
    [0, 0, /GLB 2 header/],
    [4, 1, /GLB 2 header/],
    [8, 9, /GLB 2 header/],
    [12, 13, /JSON chunk/],
    [16, 0, /JSON chunk/],
  ]) {
    const bytes = await file.arrayBuffer()
    new DataView(bytes).setUint32(offset, value, true)
    await assert.rejects(readWall(new File([bytes], 'corrupt.glb')), message)
  }
  const bytes = await file.arrayBuffer()
  const view = new DataView(bytes)
  view.setUint32(20 + view.getUint32(12, true), 0xfff0, true)
  await assert.rejects(readWall(new File([bytes], 'bad-bin.glb')), /BIN chunk/)
  await assert.rejects(readWall(glbFile('{invalid json}', binary)), /GLB JSON/)
  await assert.rejects(readWall(changed((gltf) => { gltf.buffers[0].byteLength = 45 })), /embedded BIN/)
  await assert.rejects(readWall(changed((gltf) => { gltf.bufferViews[0].byteLength = 43 })), /buffer view.*range/i)
  await assert.rejects(readWall(changed((gltf) => { gltf.accessors[0].byteOffset = 4 })), /accessor.*range/i)
  await assert.rejects(readWall(changed((gltf) => { gltf.bufferViews[0].byteStride = 8 })), /accessor.*range/i)
  await assert.rejects(readWall(changed((gltf) => { delete gltf.accessors[0].bufferView })), /backed accessor/i)
})

test('rejects invalid indices and truncated validation before loading the scene', async () => {
  const invalid = changed((_, binary) => binary.writeUInt16LE(3, 40))
  await assert.rejects(readWall(invalid), /ACCESSOR_INDEX_OOB|index.*out of bounds/i)
  await assert.rejects(readWall(changed((gltf) => {
    gltf.materials = Array.from({ length: 101 }, () => ({}))
  })), /validation.*truncat/i)
})

test('rejects unsupported GLB features with re-export guidance', async () => {
  for (const [change, feature] of [
    [(gltf) => { gltf.buffers[0].uri = 'https://example.invalid/wall.bin' }, 'URI'],
    [(gltf) => { gltf.buffers[0].uri = 'data:application/octet-stream;base64,AAAA' }, 'URI'],
    [(gltf) => { gltf.images = [{ uri: 'wall.png' }] }, 'images'],
    [(gltf) => { gltf.textures = [{ source: 0 }] }, 'textures'],
    [(gltf) => { gltf.extensionsUsed = ['KHR_mesh_quantization'] }, 'extensions'],
    [(gltf) => { gltf.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: {} } }, 'extensions'],
    [(gltf) => { gltf.accessors[0].sparse = {} }, 'sparse'],
    [(gltf) => { gltf.animations = [{}] }, 'animations'],
    [(gltf) => { gltf.skins = [{}] }, 'skins'],
    [(gltf) => { gltf.nodes[0].skin = 0 }, 'skins'],
    [(gltf) => { gltf.nodes[0].weights = [1] }, 'morph'],
    [(gltf) => { gltf.meshes[0].primitives[0].targets = [] }, 'morph'],
    [(gltf) => { gltf.meshes[0].primitives[0].mode = 5 }, 'triangle'],
    [(gltf) => { gltf.scenes.push({}) }, 'one static scene'],
    [(gltf) => { gltf.scenes[0].nodes = [] }, 'no triangles'],
  ]) await assert.rejects(readWall(changed(change)), new RegExp(feature + '.*re-export', 'i'))
})

test('rejects nonfinite transforms, invalid positions, and unreasonable world coordinates', async () => {
  const { document, binary } = fixture()
  document.nodes[0].translation = ['overflow', 0, 0]
  const json = JSON.stringify(document).replace('"overflow"', '1e400')
  await assert.rejects(readWall(glbFile(json, binary)), /finite.*translation/i)
  await assert.rejects(readWall(changed((_, bytes) => bytes.writeFloatLE(Infinity, 0))), /validation.*(FLOAT|finite)/i)
  const edge = await readWall(changed((gltf) => { gltf.nodes[0].translation = [999, 0, 0] }))
  assert.equal(edge.triangles[0].triangle.b.x, 1000)
  await assert.rejects(readWall(changed((gltf) => { gltf.nodes[0].translation = [1000, 0, 0] })), /world.*1,000 m/i)
})

test('admits exactly 1,024 nodes and 64 levels while rejecting repeated references and cycles', async () => {
  const flat = (count) => changed((gltf) => {
    gltf.nodes = Array.from({ length: count }, () => ({ mesh: 0 }))
    gltf.scenes[0].nodes = gltf.nodes.map((_, i) => i)
  })
  const chain = (depth) => changed((gltf) => {
    gltf.nodes = Array.from({ length: depth }, (_, i) => i === depth - 1 ? { mesh: 0 } : { children: [i + 1] })
  })
  assert.equal((await readWall(flat(1024))).triangles.length, 1024)
  await assert.rejects(readWall(flat(1025)), /1,024 nodes/)
  assert.equal((await readWall(chain(64))).triangles.length, 1)
  await assert.rejects(readWall(chain(65)), /depth.*64/i)
  await assert.rejects(readWall(changed((gltf) => gltf.scenes[0].nodes.push(0))), /repeated node/i)
  await assert.rejects(readWall(changed((gltf) => {
    gltf.nodes.push({ children: [2] }, { children: [1] })
  })), /cycle/i)
})

test('admits exactly 20,000 triangles and 60,000 expanded positions, counting repeated mesh uses', async () => {
  const uses = (options, instances) => changed((gltf) => {
    gltf.nodes = Array.from({ length: instances }, () => ({ mesh: 0 }))
    gltf.scenes[0].nodes = gltf.nodes.map((_, index) => index)
  }, options)
  assert.equal((await readWall(uses({ indices: 30000 }, 2))).triangles.length, 20000)
  await assert.rejects(readWall(uses({ indices: 60003 }, 1)), /20,000 triangles/)
  await assert.rejects(readWall(uses({ indices: 30003 }, 2)), /20,000 triangles/)
  assert.equal((await readWall(uses({ positions: 30000 }, 2))).triangles.length, 2)
  await assert.rejects(readWall(uses({ positions: 60001 }, 1)), /60,000.*POSITION/)
  await assert.rejects(readWall(uses({ positions: 30001 }, 2)), /60,000.*POSITION/)
})

test('caps declared accessor counts and sums aliased buffer view lengths', async () => {
  const accessorTotal = (count) => changed((gltf) => {
    gltf.bufferViews.push({ buffer: 0, byteOffset: 44, byteLength: 500000 })
    gltf.accessors.push({ bufferView: 2, componentType: 5121, count: count - 6, type: 'SCALAR' })
  }, { extraBytes: 500002 })
  assert.equal((await readWall(accessorTotal(500000))).triangles.length, 1)
  await assert.rejects(readWall(accessorTotal(500001)), /500,000.*accessor/i)
  const viewTotal = (count) => changed((gltf) => {
    for (const byteLength of [3 * MiB, 3 * MiB, count - 6 * MiB - 42]) {
      gltf.bufferViews.push({ buffer: 0, byteLength })
    }
  }, { extraBytes: 3 * MiB })
  assert.equal((await readWall(viewTotal(8 * MiB))).triangles.length, 1)
  await assert.rejects(readWall(viewTotal(8 * MiB + 1)), /8 MiB.*buffer view/i)
})
