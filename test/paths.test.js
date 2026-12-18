import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Box3, BoxGeometry, BufferGeometry, Float32BufferAttribute, Line3, Mesh, MeshStandardMaterial,
  Scene, Triangle, Vector3 } from 'three'
import { checkPaths, probeSpec, waistSegments, worldGeometry } from '../src/paths.js'
import { loadWall, writeWall } from './wall.mjs'

const spec = probeSpec(-2, -1, 1, 0.24)

async function exports(t, environmentOptions = {}, collisionOptions = {}) {
  await mkdir('runs', { recursive: true })
  const directory = await mkdtemp('runs/paths-test-')
  t.after(() => rm(directory, { recursive: true, force: true }))
  await Promise.all([
    writeWall(join(directory, 'environment.glb'), environmentOptions),
    writeWall(join(directory, 'collision.glb'), collisionOptions),
  ])
  const [environment, collision] = await Promise.all(
    ['environment', 'collision'].map(async (name) => worldGeometry(await loadWall(join(directory, name + '.glb')))))
  return { environment, collision }
}

function routes(result, file, probe) {
  return result.exports[file].routes.filter((route) => route.probe === probe)
}

test('unnamed nested wall meshes preserve the clear opening and measured wall stops', async (t) => {
  const geometry = await exports(t)
  const result = checkPaths(geometry.environment.triangles, geometry.collision.triangles, spec)
  assert.equal(result.support.passed, true)
  assert.equal(result.passed, true)
  for (const file of ['environment', 'collision']) {
    assert.equal(result.exports[file].routes.length, 4)
    assert.ok(routes(result, file, 'door').every(({ passed, firstContact }) => passed && firstContact === null))
    const walls = routes(result, file, 'wall')
    assert.ok(Math.abs(walls[0].expectedContactZ - 0.58) < 0.000001)
    assert.ok(Math.abs(walls[1].expectedContactZ - 1.42) < 0.000001)
    assert.ok(walls.every(({ passed, firstContact, expectedContactZ }) =>
      passed && Math.abs(firstContact[2] - expectedContactZ) < 0.00001))
  }
  assert.ok(waistSegments(geometry.environment.triangles).length > 0)
})

test('coplanar waist face keeps its positive-X edges for visible support', () => {
  const scene = new Scene()
  const material = new MeshStandardMaterial()
  const leftJamb = new Mesh(new BoxGeometry(0.5, 2.2, 0.24), material)
  leftJamb.position.set(-2.75, 1.1, 1)
  scene.add(leftJamb)
  const addTriangles = (triangles) => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(triangles.flat(2), 3))
    scene.add(new Mesh(geometry, material))
  }

  addTriangles([
    [[-0.8, 0.3, 0.88], [-0.8, 1.5, 0.88], [-0.8, 1.5, 1.12]],
    [[-0.8, 0.3, 0.88], [-0.8, 1.5, 1.12], [-0.8, 0.3, 1.12]],
  ])

  const triangles = worldGeometry(scene).triangles
  const points = [[-1.3, 0.97, 0.88], [-1.3, 0.97, 1.12], [-1.25, 0.97, 1]]
    .map((point) => new Vector3(...point))
  triangles.push({ triangle: new Triangle(...points), bounds: new Box3().setFromPoints(points),
    sides: points.map((point, index) => new Line3(point, points[(index + 1) % points.length])) })
  const supportEdges = waistSegments(triangles).filter((segment) =>
    segment.every((point) => point[0] > -1.7) && Math.abs(segment[0][0] - segment[1][0]) > 0)
  assert.ok(supportEdges.length > 0)

  const result = checkPaths(triangles, triangles, probeSpec(-2, -0.8, 1, 0.24))
  assert.equal(result.support.passed, true)
  assert.equal(result.exports.environment.routes.length, 4)
  assert.equal(result.exports.collision.routes.length, 4)
  assert.ok(result.exports.environment.routes.every(({ passed }) => passed))
  assert.ok(result.exports.collision.routes.every(({ passed }) => passed))
  assert.equal(result.passed, true)
})

test('a thin obstruction at 0.28 m off centre fails only the export that contains it', async (t) => {
  for (const [environmentOptions, collisionOptions, blockedFile] of [
    [{ obstruction: true }, {}, 'environment'],
    [{}, { obstruction: true }, 'collision'],
    [{ obstruction: true }, { obstruction: true }, null],
  ]) {
    const geometry = await exports(t, environmentOptions, collisionOptions)
    const result = checkPaths(geometry.environment.triangles, geometry.collision.triangles, spec)
    for (const file of ['environment', 'collision']) {
      const blocked = file === blockedFile || blockedFile === null
      assert.ok(routes(result, file, 'door').every(({ passed }) => passed === !blocked))
      assert.ok(routes(result, file, 'wall').every(({ passed }) => passed))
    }
    assert.equal(result.passed, false)
  }
})

test('missing adjacent wall and a displaced wall have distinct route failures', async (t) => {
  const missing = await exports(t, { removeAdjacent: true }, { removeAdjacent: true })
  const missingResult = checkPaths(missing.environment.triangles, missing.collision.triangles, spec)
  assert.ok(routes(missingResult, 'environment', 'wall').every(({ observedPass, diagnostic }) =>
    observedPass === true && diagnostic === 'Wall route is open'))
  assert.equal(missingResult.support.passed, false)
  assert.match(missingResult.support.diagnostic, /right side/i)

  const shifted = await exports(t, { wallOffset: 0.05 }, { wallOffset: 0.05 })
  const shiftedResult = checkPaths(shifted.environment.triangles, shifted.collision.triangles, spec)
  assert.ok(routes(shiftedResult, 'environment', 'wall').every(({ observedPass, passed, diagnostic }) =>
    observedPass === false && passed === false && diagnostic.includes('expected wall face')))
  assert.equal(shiftedResult.support.passed, true)

  const nearContact = await exports(t, { wallOffset: 0.01 }, { wallOffset: 0.01 })
  const nearResult = checkPaths(nearContact.environment.triangles, nearContact.collision.triangles, spec)
  assert.ok(routes(nearResult, 'environment', 'wall').every(({ passed, firstContact, expectedContactZ }) =>
    passed && Math.abs(firstContact[2] - expectedContactZ) <= 0.02))
})

test('probe specifications reject blank, nonfinite, equal and collapsed measurements', () => {
  for (const args of [
    ['', -1, 1, 0.24],
    [-2, Number.NaN, 1, 0.24],
    [-2, -1, Number.POSITIVE_INFINITY, 0.24],
    [Number.MAX_VALUE, -1, 1, 0.24],
    [-2, -1, Number.MAX_VALUE, 0.24],
    [-2, -2, 1, 0.24],
    [-2, -1, 1, 0],
    [-2, -1, 1, 4.6],
  ]) assert.throws(() => probeSpec(...args))
})

test('a door probe beyond the wall end leaves all routes clear but fails visible support', async (t) => {
  const geometry = await exports(t)
  const result = checkPaths(geometry.environment.triangles, geometry.collision.triangles,
    probeSpec(-3.4, -1, 1, 0.24))
  assert.ok(['environment', 'collision'].every((file) =>
    result.exports[file].routes.every(({ passed }) => passed)))
  assert.equal(result.support.passed, false)
  assert.equal(result.exports.environment.routes.length + result.exports.collision.routes.length, 8)
  assert.equal(result.passed, false)
})

test('lintel and an out-of-depth return cannot replace missing visible support', async (t) => {
  const geometry = await exports(t, { removeAdjacent: true, returnOutside: true },
    { removeAdjacent: true, returnOutside: true })
  const result = checkPaths(geometry.environment.triangles, geometry.collision.triangles, spec)
  assert.equal(result.support.passed, false)
  assert.equal(result.exports.environment.routes.length + result.exports.collision.routes.length, 8)
  assert.ok(result.support.diagnostic.includes('visible wall'))
  assert.ok(waistSegments(geometry.environment.triangles).some((segment) =>
    segment.every((point) => point[2] > 1.3)))
})

test('4.58 m wall leaves a clear start and records its near-start contact accurately', async (t) => {
  const thickSpec = probeSpec(-2, -1, 1, 4.58)
  const geometry = await exports(t, { wallThickness: 4.58 }, { wallThickness: 4.58 })
  const result = checkPaths(geometry.environment.triangles, geometry.collision.triangles, thickSpec)
  const walls = routes(result, 'environment', 'wall')
  assert.ok(walls.every(({ passed, firstContact, start, expectedContactZ }) =>
    passed && firstContact !== start && Math.abs(firstContact[2] - expectedContactZ) < 0.00001 &&
      Math.abs(firstContact[2] - start[2]) < 0.02))
  assert.equal(result.passed, true)

  const obstructed = await exports(t, { wallThickness: 4.58 },
    { wallThickness: 4.58, startObstruction: true })
  const failed = checkPaths(obstructed.environment.triangles, obstructed.collision.triangles, thickSpec)
  const blockedStart = routes(failed, 'collision', 'wall')[0]
  assert.ok(Math.abs(blockedStart.expectedContactZ - blockedStart.start[2]) < 0.02)
  assert.strictEqual(blockedStart.firstContact, blockedStart.start)
  assert.match(blockedStart.diagnostic, /start/i)
  assert.ok(failed.exports.environment.routes.every(({ passed }) => passed))
  assert.equal(failed.passed, false)
})
