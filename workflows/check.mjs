import assert from 'node:assert/strict'
import { mkdtemp, open, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { buildCase } from '../src/build.js'
import { fixtures } from '../src/fixture.js'

async function firstFault(directory) {
  const claim = await open(join(directory, 'fault-claimed'), 'wx').catch((error) => {
    if (error.code !== 'EEXIST') throw error
  })
  if (!claim) return false
  await claim.close()
  const until = Date.now() + 30000
  while (Date.now() < until) {
    const witness = await readFile(join(directory, 'sibling-committed'), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (witness) return true
    await delay(100)
  }
  throw new Error('Timed out waiting for the centered result to commit')
}

const [evidence, fixture, variant, mode] = process.argv.slice(2)
const workspace = dirname(dirname(fileURLToPath(import.meta.url)))
const bundle = process.env.ORCHESTRATOR_OUTPUT_BUNDLE_PATH
assert.ok(bundle, 'Run this command through the doorway workflow')
assert.ok(mode === 'repair' || mode === 'recovery', 'Unknown doorway command mode')
const spec = fixtures.find(({ id }) => id === fixture)
assert.ok(spec, 'Unknown doorway fixture')
const directory = resolve(workspace, evidence, mode === 'recovery' ? fixture : '.')
assert.ok(directory.startsWith(join(workspace, 'runs', 'doorway') + '/'), 'Expected evidence under runs/doorway')
assert.equal(process.cwd(), mode === 'recovery' ? directory : workspace)
const attempt = await mkdtemp(join(directory, 'attempt-'))
const mesh = join(attempt, 'mesh')
const report = await buildCase(spec, variant, mesh)
const reportPath = relative(workspace, join(mesh, 'build-report.json'))
assert.ok(Number.isInteger(report.exports.environment.triangles), 'Missing render count in ' + reportPath)
const result = {
  passed: report.passed,
  door_open: report.doorOpen,
  wall_solid: report.wallSolid,
  render_triangles: report.exports.environment.triangles,
  report_path: reportPath,
}
if (mode === 'recovery' && fixture === 'offset' && await firstFault(directory)) delete result.door_open
const json = JSON.stringify(result, null, 2) + '\n'
await writeFile(join(attempt, 'mesh-check.json'), json)
await writeFile(resolve(workspace, bundle), json)
