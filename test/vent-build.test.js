import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { validateBytes } from 'gltf-validator'
import { AnimationMixer, Box3, Triangle, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { validateBrief } from '../src/vent/brief.js'
import { buildVent } from '../src/vent/build.js'

const examples = ['twin', 'clear', 'narrow']

function brief(studs = [{ radius: 100, angle: 0 }, { radius: 200, angle: 30 }], blank = 40) {
  return { studs, blank }
}

function exportedBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}

function close(actual, expected, tolerance = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`)
}

function assertNoDegenerateTriangles(scene) {
  const triangle = new Triangle()
  const points = [new Vector3(), new Vector3(), new Vector3()]
  let count = 0
  scene.traverse((node) => {
    if (!node.isMesh) return
    assert.ok(node.geometry.index, `${node.name} is not indexed`)
    const position = node.geometry.attributes.position
    const indices = node.geometry.index.array
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) points[j].fromBufferAttribute(position, indices[i + j])
      triangle.set(...points)
      assert.ok(triangle.getArea() >= 1e-14, `${node.name} has a degenerate triangle`)
      count++
    }
  })
  return count
}

function glbDocument(bytes) {
  const view = new DataView(exportedBuffer(bytes))
  const length = view.getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(new Uint8Array(bytes.buffer, bytes.byteOffset + 20, length)))
}

function assertClosedIndexedMesh(geometry) {
  const position = geometry.attributes.position
  const indices = geometry.index.array
  const edges = new Map()
  const neighbours = Array.from({ length: indices.length / 3 }, () => new Set())
  for (let face = 0; face < indices.length / 3; face++) {
    const a = indices[face * 3]
    const b = indices[face * 3 + 1]
    const c = indices[face * 3 + 2]
    const ab = [position.getX(b) - position.getX(a), position.getY(b) - position.getY(a), position.getZ(b) - position.getZ(a)]
    const ac = [position.getX(c) - position.getX(a), position.getY(c) - position.getY(a), position.getZ(c) - position.getZ(a)]
    const area = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0])
    assert.ok(area > 1e-12, `degenerate Arm face ${face}`)
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = `${Math.min(from, to)}:${Math.max(from, to)}`
      const edge = edges.get(key) ?? { count: 0, winding: 0, faces: [] }
      edge.count++
      edge.winding += from < to ? 1 : -1
      edge.faces.push(face)
      edges.set(key, edge)
    }
  }
  for (const { count, winding, faces } of edges.values()) {
    assert.equal(count, 2)
    assert.equal(winding, 0)
    neighbours[faces[0]].add(faces[1])
    neighbours[faces[1]].add(faces[0])
  }
  const visited = new Set([0])
  const queue = [0]
  while (queue.length) for (const face of neighbours[queue.pop()]) {
    if (!visited.has(face)) {
      visited.add(face)
      queue.push(face)
    }
  }
  assert.equal(visited.size, indices.length / 3)
}

test('brief limits', () => {
  const extremes = brief([{ radius: 90, angle: -20 }, { radius: 250, angle: 45 }], 20)
  assert.deepEqual(validateBrief(extremes), extremes)
  assert.deepEqual(validateBrief(brief([{ radius: 250, angle: 45 }, { radius: 90, angle: -20 }], 60)),
    brief([{ radius: 250, angle: 45 }, { radius: 90, angle: -20 }], 60))

  assert.deepEqual(validateBrief(brief([{ radius: 90, angle: 0 }, { radius: 110, angle: 0 }])),
    brief([{ radius: 90, angle: 0 }, { radius: 110, angle: 0 }]))

  const invalid = [
    null,
    [],
    {},
    { ...brief(), label: 'Twin' },
    { ...brief([{ radius: 100, angle: 0 }]) },
    brief([{ radius: 100, angle: 0 }, { radius: 100, angle: 20 }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100, angle: 0, label: 'first' }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100.5, angle: 0 }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100, angle: 0.5 }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100, angle: Infinity }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100, angle: NaN }, { radius: 200, angle: 30 }]),
    brief([{ radius: -Infinity, angle: 0 }, { radius: 200, angle: 30 }]),
    brief([{ radius: 89, angle: 0 }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100, angle: 0 }, { radius: 251, angle: 30 }]),
    brief([{ radius: 100, angle: -21 }, { radius: 200, angle: 30 }]),
    brief([{ radius: 100, angle: 0 }, { radius: 200, angle: 46 }]),
    brief([{ radius: 100, angle: 0 }, { radius: 119, angle: 0 }]),
    brief([{ radius: 100, angle: 0 }, { radius: 100, angle: 0 }]),
    brief([{ radius: 100, angle: 0 }, { radius: 200, angle: 30 }], 19),
    brief([{ radius: 100, angle: 0 }, { radius: 200, angle: 30 }], 61),
    brief([{ radius: 100, angle: 0 }, { radius: 200, angle: 30 }], 40.5),
  ]
  for (const value of invalid) assert.throws(() => validateBrief(value))
})

test('rejects holes in arm stations', async () => {
  await assert.rejects(buildVent([[0, 0, 0], [160, , 0], [320, 0, 0]]), TypeError)
  await assert.rejects(buildVent([[0, 0, 0], , [320, 0, 0]]), TypeError)
})

test('identical stock', async () => {
  for (const name of examples) {
    const input = JSON.parse(await readFile(new URL(`../examples/vent/${name}.json`, import.meta.url), 'utf8'))
    assert.deepEqual(validateBrief(input), input)
  }

  const stock = await buildVent()
  assert.ok(stock instanceof Uint8Array)
  assert.ok(stock.byteLength > 0)
  assert.deepEqual(await buildVent(), stock)
  const validation = await validateBytes(stock, { format: 'glb' })
  assert.equal(validation.issues.numErrors, 0)
  assert.equal(validation.issues.numWarnings, 0)
  assert.equal(validation.issues.messages.some(({ code }) => code === 'ACCESSOR_INDEX_TRIANGLE_DEGENERATE'), false)

  const { scene, animations } = await new GLTFLoader().parseAsync(exportedBuffer(stock), '')
  assert.ok(assertNoDegenerateTriangles(scene) > 0)
  const document = glbDocument(stock)
  const nodeByName = new Map(document.nodes.map((node) => [node.name, node]))
  const vent = scene.getObjectByName('Vent')
  const shaft = scene.getObjectByName('Shaft')
  assert.ok(vent && !vent.isMesh)
  assert.ok(shaft && !shaft.isMesh)
  assert.equal(vent.children.map((node) => node.name).sort().join(','), 'BearingL,BearingR,Frame,Shaft')
  assert.equal(shaft.parent, vent)
  assert.equal(shaft.children.map((node) => node.name).sort().join(','), 'Arm,Axle,Glass,Grip,Hub,Rail,Sash')
  assert.equal(nodeByName.get('Vent').mesh, undefined)
  assert.equal(nodeByName.get('Shaft').mesh, undefined)
  for (const node of document.nodes.filter((candidate) => candidate.mesh !== undefined)) {
    assert.equal(document.meshes[node.mesh].primitives.length, 1, `${node.name} primitive count`)
    assert.ok(document.meshes[node.mesh].primitives[0].indices !== undefined, `${node.name} index accessor`)
  }
  const frame = scene.getObjectByName('Frame')
  frame.geometry.computeBoundingBox()
  close(frame.geometry.boundingBox.min.x, -0.6)
  close(frame.geometry.boundingBox.max.x, 0.6)
  close(frame.geometry.boundingBox.min.z, -0.85)
  close(frame.geometry.boundingBox.max.z, 0.05)
  close(frame.geometry.boundingBox.max.y, -0.018)
  const rail = scene.getObjectByName('Rail')
  rail.geometry.computeBoundingBox()
  close((rail.geometry.boundingBox.min.y + rail.geometry.boundingBox.max.y) / 2, 0)
  close((rail.geometry.boundingBox.min.z + rail.geometry.boundingBox.max.z) / 2, -0.8)
  const axle = scene.getObjectByName('Axle')
  axle.geometry.computeBoundingBox()
  close(axle.geometry.boundingBox.max.x, 0.625)
  close(scene.getObjectByName('BearingL').position.x, -0.57)
  close(scene.getObjectByName('BearingR').position.x, 0.57)
  assert.equal(animations.length, 1)
  assert.equal(animations[0].tracks.length, 1)
  assert.match(animations[0].tracks[0].name, /Shaft\.quaternion/)
  assert.deepEqual([...animations[0].tracks[0].times], [0, 1, 2])
  close(animations[0].tracks[0].values[4], Math.sin(Math.PI / 12))
  close(animations[0].tracks[0].values[7], Math.cos(Math.PI / 12))
  assert.equal(document.animations.length, 1)
  assert.equal(document.animations[0].channels.length, 1)
  assert.equal(document.animations[0].samplers[0].interpolation, 'LINEAR')
  assert.equal(document.nodes[document.animations[0].channels[0].target.node].name, 'Shaft')
  assert.equal(document.animations[0].channels[0].target.path, 'rotation')

  const mixer = new AnimationMixer(scene)
  mixer.clipAction(animations[0]).play()
  const frameBounds = new Box3().setFromObject(frame)
  const sweep = [...Array(7)].map((_, i) => i / 6).concat([...Array(5)].map((_, i) => 1 + (i + 1) / 6), [2])
  for (const time of sweep) {
    mixer.setTime(time)
    scene.updateMatrixWorld(true)
    const sashBounds = new Box3().setFromObject(scene.getObjectByName('Sash'))
    const railBounds = new Box3().setFromObject(rail)
    assert.ok(sashBounds.min.y > frameBounds.max.y, `Sash meets Frame at ${time}s`)
    assert.ok(railBounds.min.y >= frameBounds.max.y - 1e-5, `Rail crosses Frame at ${time}s`)
  }

  const arm = scene.getObjectByName('Arm')
  assert.ok(arm?.isMesh)
  assert.ok(arm.geometry.index)
  assert.equal(arm.geometry.groups.length, 0)
  assert.equal(arm.geometry.attributes.position.count, 50)
  assertClosedIndexedMesh(arm.geometry)

  const bent = await buildVent([[0, 0, 0], [110, 24, 12.3], [210, 24, -6.3], [320, 0, -12.3]])
  assert.notDeepEqual(bent, stock)
  const bentValidation = await validateBytes(bent, { format: 'glb' })
  assert.equal(bentValidation.issues.numErrors, 0)
  assert.equal(bentValidation.issues.messages.some(({ code }) => code === 'ACCESSOR_INDEX_TRIANGLE_DEGENERATE'), false)
  const bentScene = (await new GLTFLoader().parseAsync(exportedBuffer(bent), '')).scene
  assert.ok(assertNoDegenerateTriangles(bentScene) > 0)
  for (const name of ['Frame', 'BearingL', 'BearingR', 'Shaft', 'Axle', 'Sash', 'Glass', 'Rail', 'Hub', 'Grip']) {
    const original = scene.getObjectByName(name)
    const revised = bentScene.getObjectByName(name)
    assert.deepEqual(revised.position.toArray(), original.position.toArray(), `${name} position`)
    if (original.isMesh) {
      assert.deepEqual(revised.geometry.attributes.position.array, original.geometry.attributes.position.array, `${name} shape`)
      assert.deepEqual(revised.geometry.index.array, original.geometry.index.array, `${name} indices`)
    }
  }
})
