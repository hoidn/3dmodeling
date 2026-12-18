import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { Group } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { buildCase } from '../src/build.js'
import { evaluate } from '../src/evaluate.js'
import { denseMesh, fixtures } from '../src/fixture.js'
import { writeGlb } from '../src/glb.js'
import { simplify } from '../src/simplify.js'

const [spec, offset] = fixtures

function passages(report, file, probe) {
  const routes = report.exports[file].routes.filter((route) => route.probe === probe)
  assert.deepEqual(routes.map((route) => route.direction), ['forward', 'reverse'])
  return routes.map((route) => route.observedPass)
}

async function attempt(t, fixture, variant) {
  await mkdir('runs', { recursive: true })
  const root = await mkdtemp('runs/evaluate-test-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, variant)
  const report = await buildCase(fixture, variant, directory)
  return { directory, report }
}

test('sealing only the collider blocks both door routes on that export alone', async (t) => {
  const { directory, report } = await attempt(t, spec, 'sealed')
  assert.equal(report.passed, false)
  assert.equal(report.doorOpen, false)
  assert.equal(report.wallSolid, true)
  assert.equal(report.dimensionsPassed, true)
  assert.deepEqual(passages(report, 'environment', 'door'), [true, true])
  assert.deepEqual(passages(report, 'collision', 'door'), [false, false])
  assert.deepEqual(passages(report, 'environment', 'wall'), [false, false])
  assert.deepEqual(passages(report, 'collision', 'wall'), [false, false])

  const [forward, reverse] = report.exports.collision.routes.filter(({ probe }) => probe === 'door')
  assert.deepEqual(forward.start, [spec.doorCenter, 1.6, spec.wallZ - 2.6])
  assert.deepEqual(forward.end, [spec.doorCenter, 1.6, spec.wallZ + 2.6])
  assert.deepEqual(reverse.start, forward.end)
  assert.deepEqual(reverse.end, forward.start)
  assert.ok(Math.abs(forward.firstContact[2] - (spec.wallZ - 0.325)) < 0.00001)
  assert.ok(Math.abs(reverse.firstContact[2] - (spec.wallZ + 0.325)) < 0.00001)
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'build-report.json'))), report)
})

test('removing the wall opens both wall routes while both span witnesses remain', async (t) => {
  const { report } = await attempt(t, offset, 'missing')
  assert.equal(report.passed, false)
  assert.equal(report.doorOpen, true)
  assert.equal(report.wallSolid, false)
  for (const file of ['environment', 'collision']) {
    assert.deepEqual(passages(report, file, 'door'), [true, true])
    assert.deepEqual(passages(report, file, 'wall'), [true, true])
    const { jambs, span } = report.exports[file].dimensions
    assert.ok(jambs.every((jamb) => !jamb.passed && jamb.diagnostic.includes('Missing')))
    assert.equal(span.passed, true)
  }
})

test('both clean fixtures pass with deterministic counts and intact dense baselines', async (t) => {
  for (const fixture of fixtures) {
    const { directory, report } = await attempt(t, fixture, 'clean')
    const control = await attempt(t, fixture, 'missing')
    assert.equal(report.passed, true)
    assert.equal(report.exports.dense.sha256, control.report.exports.dense.sha256)
    assert.equal(report.exports.dense.triangles, 48384)
    assert.equal(report.exports.environment.triangles, 5376)
    assert.equal(report.exports.collision.triangles, 1344)
    const { variant, ...evaluation } = report
    assert.equal(variant, 'clean')
    assert.deepEqual(await evaluate(directory, fixture), evaluation)
    await assert.rejects(buildCase(fixture, 'sealed', directory))
    assert.deepEqual(JSON.parse(await readFile(join(directory, 'build-report.json'))), report)
  }
})

test('capsule catches a thin extra triangle at grazing offsets and clears a gap', async (t) => {
  const { directory } = await attempt(t, spec, 'clean')
  const mesh = simplify(denseMesh(spec), 3)
  for (const [offset, bottom, open] of [[0.28, 0.5, false], [0.3, 0.5, false],
    [0.3001, 0.5, true], [0.24, 1.72, true]]) {
    const x = spec.doorCenter + offset
    const blocker = {
      name: 'unexpected-decoration',
      positions: new Float32Array([x, bottom, 2.9999, x, bottom + 0.8, 3, x, bottom, 3.0001]),
      indices: new Uint16Array([0, 1, 2]),
    }
    await writeGlb(join(directory, 'environment.glb'), [...mesh, blocker])
    const report = await evaluate(directory, spec)
    assert.deepEqual(passages(report, 'environment', 'door'), [open, open])
    assert.deepEqual(passages(report, 'collision', 'door'), [true, true])
    assert.equal(report.passed, open)
  }
})

test('measurements identify a shifted jamb, a short independent span and a malformed export', async (t) => {
  const { directory } = await attempt(t, spec, 'clean')
  const mesh = simplify(denseMesh(spec), 3)
  for (const { name, positions } of mesh) {
    for (let i = 0; i < positions.length; i += 3) {
      if (Math.abs(positions[i] - spec.reference.jambX[1]) < 1e-6) positions[i] += 0.05
      if (name.startsWith('return-')) positions[i + 1] *= 0.95
    }
  }

  await writeGlb(join(directory, 'environment.glb'), mesh)
  let report = await evaluate(directory, spec)
  const { jambs, span } = report.exports.environment.dimensions
  assert.equal(report.passed, false)
  assert.equal(report.doorOpen, true)
  assert.equal(report.wallSolid, true)
  assert.equal(jambs[0].passed, true)
  assert.equal(jambs[1].passed, false)
  assert.ok(Math.abs(jambs[1].measuredMeters - 3.5) < 1e-6)
  assert.equal(span.passed, false)
  assert.ok(Math.abs(span.measuredMeters - 1.9) < 1e-6)
  assert.equal(report.exports.collision.dimensions.passed, true)

  await writeFile(join(directory, 'collision.glb'), 'incorrect GLB')
  report = await evaluate(directory, spec)
  assert.equal(report.passed, false)
  assert.equal(report.exports.collision.validation.passed, false)
  assert.match(report.exports.collision.sha256, /^[a-f0-9]{64}$/)
  assert.ok(report.exports.collision.validation.diagnostics.length)
  assert.deepEqual(passages(report, 'collision', 'door'), [null, null])
})

test('GLB node transforms affect witness measurements in world space', async (t) => {
  const { directory } = await attempt(t, spec, 'clean')
  await transformExport(join(directory, 'collision.glb'), (scene) => {
    scene.getObjectByName('return-end').scale.y = 0.95
    scene.getObjectByName('wall-jamb-left-0').position.x = -0.05
  })

  const report = await evaluate(directory, spec)
  const { jambs, span } = report.exports.collision.dimensions
  assert.equal(report.passed, false)
  assert.equal(report.doorOpen, true)
  assert.equal(report.wallSolid, true)
  assert.equal(report.exports.environment.dimensions.passed, true)
  assert.equal(jambs[0].passed, false)
  assert.ok(Math.abs(jambs[0].errorMeters - 0.05) < 1e-6)
  assert.ok(Math.abs(span.measuredMeters - 1.9) < 1e-6)
})

for (const [file, side, row] of [['environment', 'left', 0], ['collision', 'right', 1]]) {
  const name = `wall-jamb-${side}-${row}`
  test(`${file} requires the ${name} witness even with the other strip present`, async (t) => {
    const { directory } = await attempt(t, spec, 'clean')
    await transformExport(join(directory, file + '.glb'), (scene) => {
      assert.ok(scene.getObjectByName(`wall-jamb-${side}-${1 - row}`))
      scene.getObjectByName(name).removeFromParent()
    })

    const report = await evaluate(directory, spec)
    const { validation, dimensions } = report.exports[file]
    const jamb = dimensions.jambs.find((witness) => witness.side === side)
    const other = file === 'environment' ? 'collision' : 'environment'
    assert.equal(validation.passed, true)
    assert.equal(report.doorOpen, true)
    assert.equal(report.wallSolid, true)
    assert.equal(report.exports[other].dimensions.passed, true)
    assert.equal(dimensions.span.passed, true)
    assert.ok(dimensions.jambs.find((witness) => witness.side !== side).passed)
    assert.equal(jamb.passed, false)
    assert.ok(jamb.diagnostic.includes(name))
    assert.equal(report.passed, false)
  })
}

test('contact elsewhere on the path cannot stand in for the adjacent wall', async (t) => {
  const { directory } = await attempt(t, spec, 'clean')
  await transformExport(join(directory, 'collision.glb'), (scene) => {
    const moved = new Group()
    moved.position.z = 1
    moved.add(...scene.children)
    scene.add(moved)
  })

  const report = await evaluate(directory, spec)
  assert.equal(report.passed, false)
  assert.equal(report.doorOpen, true)
  assert.equal(report.dimensionsPassed, true)
  assert.equal(report.wallSolid, false)
  assert.deepEqual(passages(report, 'collision', 'wall'), [false, false])
  for (const route of report.exports.collision.routes.filter(({ probe }) => probe === 'wall')) {
    assert.equal(route.passed, false)
    assert.match(route.diagnostic, /expected wall face/)
    assert.ok(Math.abs(route.firstContact[2] - route.expectedContactZ - 1) < 0.01)
  }
})

async function transformExport(file, transform) {
  const bytes = new Uint8Array(await readFile(file))
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '')
  transform(scene)
  const transformed = await new GLTFExporter().parseAsync(scene, { binary: true })
  await writeFile(file, new Uint8Array(transformed))
}
