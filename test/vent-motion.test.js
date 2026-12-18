import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateBytes } from 'gltf-validator'
import { buildVent } from '../src/vent/build.js'
import { decodeVent } from '../src/vent/decode.js'
import { motion } from '../src/vent/motion.js'
import { mutateGLB, overBudget, removeWitness, shiftPart } from './vent-mutations.mjs'

const brief = { studs: [{ radius: 120, angle: 13 }, { radius: 215, angle: 23 }], blank: 53 }
const stock = await buildVent()
const straight = [[0, 0, 0], [320, 0, 0]]
const h = 140 * Math.tan(Math.PI / 45)
const bent = [[0, 0, 4], [140, h, 4], [180, h, -4], [320, 0, -4]]

async function valid(bytes) {
  const { issues } = await validateBytes(bytes, { format: 'glb' })
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages))
}

async function fails(bytes, reason, code, revision) {
  await valid(bytes)
  const result = await motion(bytes, brief, revision)
  assert.equal(result.passed, false)
  assert.equal(result.reason, reason, JSON.stringify(result))
  if (code) assert.equal(result.metrics.premise.code, code)
}

test('motion both legs', async () => {
  const result = await motion(stock, brief)
  assert.equal(result.passed, true, JSON.stringify(result))
  assert.equal(result.metrics.validation.errors, 0)
  assert.ok(result.metrics.storedTriangles <= 15000)
  assert.equal(result.metrics.instancedTriangles, result.metrics.storedTriangles)
  const poses = result.metrics.poses
  assert.equal(poses.length, 13)
  for (const [i, expected] of [[0, 0], [3, 207], [6, 400], [9, 207], [12, 0]]) {
    assert.ok(Math.abs(poses[i].lift - expected) <= 2)
  }
  assert.deepEqual(poses.flatMap((pose) => pose.contacts), Array(2).fill({
    fixed: 'Frame', moving: 'Rail', kind: 'allowed',
  }))
  assert.equal(JSON.stringify(result), JSON.stringify(await motion(stock, brief)))
})

test('semantic negatives', async () => {
  await fails(removeWitness(stock, 'Grip'), 'failed-premise', 'missing-witness')
  await fails(mutateGLB(stock, ({ node }) => { node('Rail').name = 'Other' }), 'failed-premise', 'missing-witness')
  await fails(mutateGLB(stock, ({ document, node }) => {
    const grip = document.nodes.indexOf(node('Grip'))
    node('Shaft').children = node('Shaft').children.filter((index) => index !== grip)
    node('Vent').children.push(grip)
  }), 'failed-premise', 'missing-witness')
  await fails(mutateGLB(stock, ({ node }) => { node('Shaft').translation = [0.005, 0, 0] }), 'failed-premise', 'pivot')
  await fails(mutateGLB(stock, ({ node }) => { node('Shaft').translation = [0, 0.0000001, 0] }), 'failed-premise', 'pivot')
  await fails(mutateGLB(stock, ({ node }) => { node('BearingL').translation = [-0.56, 0, 0] }), 'failed-premise', 'transform')
  await fails(shiftPart(stock, 'BearingL', [0.01, 0, 0]), 'motion-quality')
  await fails(shiftPart(stock, 'Grip', [0, 0.02, 0]), 'motion-quality')
  await fails(shiftPart(stock, 'Rail', [0, 0.02, 0]), 'motion-quality')
  await fails(mutateGLB(stock, ({ document, read, write }) => {
    const index = document.animations[0].samplers[0].output
    const values = read(index)
    values.splice(8, 4, Math.fround(Math.sin(0.1)), 0, 0, Math.fround(Math.cos(0.1)))
    write(index, values)
  }), 'failed-premise', 'animation')
  await fails(mutateGLB(stock, ({ document, read, write }) => {
    const index = document.animations[0].samplers[0].output
    const values = read(index)
    values[5] = Math.fround(0.0000001)
    write(index, values)
  }), 'failed-premise', 'animation')
  await fails(mutateGLB(stock, ({ document }) => {
    document.animations.push(structuredClone(document.animations[0]))
  }), 'failed-premise', 'animation')
  await fails(mutateGLB(stock, ({ document, node }) => {
    const animation = document.animations[0]
    animation.channels.push({ sampler: 0, target: { node: document.nodes.indexOf(node('Grip')), path: 'rotation' } })
  }), 'failed-premise', 'animation')
  await fails(mutateGLB(stock, ({ document, node, primitive }) => {
    document.meshes[node('Arm').mesh].primitives.push(structuredClone(primitive('Grip')))
  }), 'failed-premise', 'primitive-census')
  await fails(mutateGLB(stock, ({ primitive }) => {
    primitive('Arm').mode = 5
  }), 'failed-premise', 'unsupported-format')
  await fails(mutateGLB(stock, ({ document }) => {
    document.materials[0].pbrMetallicRoughness.roughnessFactor = 0.45
  }), 'motion-quality', null, { stock, stations: straight })
})

test('unreadable or unsafe', async () => {
  const truncated = stock.slice(0, -4)
  const badChunk = stock.slice()
  new DataView(badChunk.buffer).setUint32(16, 0, true)
  const longBuffer = mutateGLB(stock, ({ document }) => { document.buffers[0].byteLength += 4 })
  const nonfinite = mutateGLB(stock, ({ positions }) => positions('Arm', (values) => { values[0] = Infinity }))
  const external = mutateGLB(stock, ({ document }) => { document.buffers[0].uri = 'https://example.invalid/vent.bin' })
  const compressed = mutateGLB(stock, ({ document }) => { document.extensionsUsed = ['KHR_draco_mesh_compression'] })
  const badIndex = mutateGLB(stock, ({ primitive, read, write }) => {
    const index = primitive('Arm').indices
    const indices = read(index)
    indices[0] = 50
    write(index, indices)
  })
  for (const bytes of [truncated, badChunk, longBuffer, nonfinite, external, compressed, badIndex]) {
    await assert.rejects(decodeVent(bytes))
    await assert.rejects(motion(bytes, brief))
  }
  const invalidMaterial = mutateGLB(stock, ({ document }) => { document.materials[0].alphaMode = 'WRONG' })
  const result = await motion(invalidMaterial, brief)
  assert.equal(result.reason, 'validator-errors')
  assert.ok(result.metrics.validation.errors > 0)
})

test('stored triangle budget', async () => {
  const bytes = overBudget(stock)
  await valid(bytes)
  const result = await motion(bytes, brief)
  assert.equal(result.reason, 'triangle-budget')
  assert.equal(result.metrics.storedTriangles, 15001)
  assert.equal(result.metrics.instancedTriangles, 15001)
})

test('unreferenced positions cannot stand in for rendered surfaces', async () => {
  for (const name of ['Rail', 'Frame', 'Sash', 'Glass']) {
    const bytes = mutateGLB(stock, ({ primitive, read, write }) => {
      const index = primitive(name).indices
      write(index, read(index).slice(0, 3))
    })
    await valid(bytes)
    const measured = await motion(bytes, brief)
    assert.equal(measured.reason, 'motion-quality', name)
    assert.ok(measured.metrics.issues.includes(name + '-surface'))
    assert.equal(measured.metrics.dimensions[name], undefined)
    assert.deepEqual(measured.metrics.poses, [])
  }
})

test('only the axle outboard rim can have open surface edges', async () => {
  for (const name of ['Rail', 'Axle']) {
    const bytes = mutateGLB(stock, ({ primitive, read, write }) => {
      const index = primitive(name).indices
      const faces = read(index)
      const kept = faces.slice(3)
      assert.equal(new Set(kept).size, new Set(faces).size)
      write(index, kept)
    })
    await valid(bytes)
    const measured = await motion(bytes, brief)
    assert.equal(measured.reason, 'motion-quality', name)
    assert.ok(measured.metrics.issues.includes(name + '-surface'))
  }
})

test('tube integrity', async () => {
  const thin = mutateGLB(stock, ({ positions }) => positions('Arm', (values) => {
    for (let i = 0; i < 48; i++) {
      const offset = i * 3
      values[offset] = Math.fround(0.645 + (values[offset] - 0.645) * 0.75)
      values[offset + 1] = Math.fround(values[offset + 1] * 0.75)
    }
  }))
  await fails(thin, 'motion-quality')
  await fails(shiftPart(stock, 'Arm', [0.001, 0, 0]), 'motion-quality')
  await fails(mutateGLB(stock, ({ primitive, read, write }) => {
    const index = primitive('Arm').indices
    const values = read(index)
    for (let i = 0; i < 48 * 3; i += 3) [values[i], values[i + 1]] = [values[i + 1], values[i]]
    write(index, values)
  }), 'motion-quality')
  await fails(mutateGLB(stock, ({ primitive, read, write }) => {
    const index = primitive('Arm').indices
    write(index, read(index).slice(3))
  }), 'motion-quality')
  const along = [[0, 0, 0], [80, 0, 0], [160, 0, 0], [320, 0, 0]]
  await fails(mutateGLB(await buildVent(along), ({ positions }) => positions('Arm', (values) => {
    for (let i = 24; i < 48; i++) values[i * 3 + 2] = Math.fround(-0.161)
  })), 'motion-quality', null, { stock, stations: along })
  const outside = [[0, 0, 0], [160, 54, 0], [320, 0, 0]]
  await fails(await buildVent(outside), 'motion-quality', null, { stock, stations: outside })
  await fails(stock, 'motion-quality', null, { stock, stations: bent })
})

test('valid revision and stock comparator', async () => {
  const revision = await buildVent(bent)
  const reordered = mutateGLB(revision, ({ document }) => {
    const last = document.accessors.length - 1
    document.accessors.reverse()
    for (const mesh of document.meshes) for (const part of mesh.primitives) {
      part.indices = last - part.indices
      for (const key of Object.keys(part.attributes)) part.attributes[key] = last - part.attributes[key]
    }
    for (const sampler of document.animations[0].samplers) {
      sampler.input = last - sampler.input
      sampler.output = last - sampler.output
    }
  })
  assert.equal((await motion(reordered, brief, { stock, stations: bent })).passed, true)
  const altered = await motion(reordered, brief, { stock: shiftPart(stock, 'Grip', [0, 0.02, 0]), stations: bent })
  assert.ok(altered.metrics.issues.includes('invalid-stock-comparator'))
  assert.ok(altered.metrics.stock.issues.includes('Grip-dimensions'))
})

test('sampled solid interference and containment', async () => {
  const across = shiftPart(stock, 'Sash', [0, -0.07, 0])
  await valid(across)
  const crossing = await motion(across, brief)
  assert.equal(crossing.reason, 'motion-quality')
  assert.ok(crossing.metrics.poses[0].contacts.some(({ fixed, moving, kind }) =>
    fixed === 'Frame' && moving === 'Sash' && kind === 'interference'))

  const inside = mutateGLB(stock, ({ positions }) => positions('Sash', (values) => {
    // Move the middle glazing bar inside the thickness of the fixed side frame.
    for (let i = values.length * 6 / 7; i < values.length; i += 3) {
      values[i] = Math.fround(values[i] + 0.575)
      values[i + 1] = Math.fround(values[i + 1] - 0.113)
    }
  }))
  await valid(inside)
  const enclosed = await motion(inside, brief)
  assert.equal(enclosed.reason, 'motion-quality')
  assert.ok(enclosed.metrics.poses[0].contacts.some(({ fixed, moving, kind }) =>
    fixed === 'Frame' && moving === 'Sash' && kind === 'containment'))
})
