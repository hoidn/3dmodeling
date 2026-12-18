import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Box3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import validator from 'gltf-validator'
import { denseMesh, fixtures } from '../src/fixture.js'
import { writeGlb, writeMeshes } from '../src/glb.js'
import { simplify } from '../src/simplify.js'

async function reopen(file) {
  const bytes = new Uint8Array(await readFile(file))
  const result = await validator.validateBytes(bytes, { uri: file })
  assert.equal(result.issues.numErrors, 0, JSON.stringify(result.issues.messages))
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '')
  scene.updateMatrixWorld()
  return scene
}

function wallTriangles(scene) {
  let count = 0
  scene.traverse((node) => {
    if (node.isMesh && node.name.startsWith('wall-')) count += node.geometry.index.count / 3
  })
  return count
}

for (const spec of fixtures) {
  test(`${spec.id} has reproducible relief and smaller valid exports`, async (t) => {
    const directory = await temporaryDirectory(t)
    const dense = denseMesh(spec)
    assert.deepEqual(dense, denseMesh(spec))

    const front = dense.find((patch) => patch.name.startsWith('wall-front-'))
    const vertexZ = (column, row) => front.positions[(row * front.columns + column) * 3 + 2]
    assert.equal(vertexZ(0, 0), vertexZ(1, 0))
    assert.notEqual(vertexZ(1, 1), vertexZ(0, 0))

    const environment = simplify(dense, 3)
    const collision = simplify(dense, 6)
    await writeMeshes(directory, { dense, environment, collision })

    const scenes = await Promise.all(
      ['dense', 'environment', 'collision'].map((name) => reopen(join(directory, `${name}.glb`))),
    )
    const [denseCount, environmentCount, collisionCount] = scenes.map(wallTriangles)
    assert.ok(environmentCount > 0 && environmentCount <= denseCount * 0.2)
    assert.ok(collisionCount > 0 && collisionCount < environmentCount)

    assertClosedSurface(scenes[1])
    assertClosedSurface(scenes[2])

    for (const scene of scenes) {
      const witness = scene.getObjectByName('return-end')
      assert.ok(witness)
      const bounds = new Box3().setFromObject(witness, true)
      assert.equal(bounds.max.y - bounds.min.y, spec.reference.spanMeters)
      assert.ok(scene.children.some((node) => node.name.startsWith('wall-jamb-left-')))
      assert.ok(scene.children.some((node) => node.name.startsWith('wall-jamb-right-')))
    }
  })
}

test('reopened jamb follows shifted source vertices', async (t) => {
  const directory = await temporaryDirectory(t)
  const spec = fixtures[0]
  const dense = denseMesh(spec)
  const originalX = spec.reference.jambX[0]
  const shiftedX = originalX - 0.07
  for (const { positions } of dense) {
    for (let i = 0; i < positions.length; i += 3) {
      if (Math.abs(positions[i] - originalX) < 1e-6) positions[i] = shiftedX
    }
  }

  const file = join(directory, 'shifted.glb')
  await writeGlb(file, simplify(dense, 5))
  const scene = await reopen(file)
  const jamb = scene.children.find((node) => node.name.startsWith('wall-jamb-left-'))
  const vertices = jamb.geometry.getAttribute('position')
  for (let i = 0; i < vertices.count; i++) {
    assert.ok(Math.abs(vertices.getX(i) - shiftedX) < 1e-6)
  }
  assert.equal(spec.reference.jambX[0], originalX)
})

function assertClosedSurface(scene) {
  const edges = new Map()
  for (const node of scene.children) {
    const { index } = node.geometry
    const positions = node.geometry.getAttribute('position')
    const keys = Array.from({ length: positions.count }, (_, i) =>
      [positions.getX(i), positions.getY(i), positions.getZ(i)].join(','))
    for (let i = 0; i < index.count; i += 3) {
      for (let corner = 0; corner < 3; corner++) {
        const a = keys[index.getX(i + corner)]
        const b = keys[index.getX(i + (corner + 1) % 3)]
        const key = a < b ? a + ' ' + b : b + ' ' + a
        const [uses, winding] = edges.get(key) ?? [0, 0]
        edges.set(key, [uses + 1, winding + (a < b ? 1 : -1)])
      }
    }
  }
  for (const [edge, counts] of edges) assert.deepEqual(counts, [2, 0], edge)
}

async function temporaryDirectory(t) {
  await mkdir('runs', { recursive: true })
  const directory = await mkdtemp('runs/mesh-test-')
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}
