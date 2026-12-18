import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { checkDirectory, readArtifact, readPrivate, recipe, root, saveArtifact, sha256 } from '../../src/vent/artifacts.js'
import { validateBrief } from '../../src/vent/brief.js'
import { buildVent } from '../../src/vent/build.js'
import { fit } from '../../src/vent/fit.js'
import { motion } from '../../src/vent/motion.js'
import { route } from '../../src/vent/route.js'

const [command, document] = process.argv.slice(2)
const input = JSON.parse(await readPrivate(relative(root, resolve(root, document))))
const target = resolve(root, process.env.ORCHESTRATOR_OUTPUT_BUNDLE_PATH)
assert.equal(target, join(dirname(resolve(root, document)), 'result.json'))
const { job, stock, checks, role, asset, plans } = input
const { directory, brief_sha, recipe_sha } = job
const brief = validateBrief(job.brief)
checkDirectory(directory)
assert.deepEqual(job, JSON.parse(await readPrivate(join(directory, 'launch.json'))).job)
assert.equal(job.script, process.argv[1])
assert.equal(sha256(JSON.stringify(brief)), brief_sha, 'Brief digest mismatch')
assert.equal(sha256(JSON.stringify(await recipe())), recipe_sha, 'Recipe digest mismatch')
const phase = plans?.length ? 'revision' : 'stock'
assert.equal(process.cwd(), command === 'inspect' ? join(root, directory, phase, role) : root)

const lineage = (stock_sha, fit_sha = '', route_sha = '') => ({
  brief_sha, recipe_sha, stock_sha, fit_sha, route_sha,
})

async function stockBytes() {
  assert.deepEqual(stock, { glb: stock.glb, ...lineage(stock.glb.sha) })
  return readArtifact(directory, 'stock', stock.glb)
}

async function repairInputs() {
  assert.equal(checks.length, 2)
  const glb_sha = stock.glb.sha
  const byRole = Object.fromEntries(checks.map((check) => [check.role, check]))
  const prior = {}
  for (const role of ['fit', 'motion']) {
    const { measurement } = byRole[role]
    const data = JSON.parse(await readArtifact(directory, 'stock/' + role, measurement))
    const { passed, reason } = data
    assert.deepEqual(byRole[role],
      { ...lineage(glb_sha), glb_sha, role, passed, reason, measurement })
    prior[role] = data
  }
  assert.ok(prior.motion.passed && !prior.fit.passed && prior.fit.reason === 'violation')
  assert.ok(prior.fit.metrics.studs.some(({ upper }) => upper < 3), 'No measured violation')
  const fit_sha = byRole.fit.measurement.sha
  return { brief_sha, stock_sha: glb_sha, fit_sha }
}

async function selectedRoute(plan) {
  const expected = await repairInputs()
  const evidence = JSON.parse(await readArtifact(directory, 'repair', plan.evidence))
  assert.deepEqual(plan, { ...expected, found: true, evidence: plan.evidence })
  assert.deepEqual(evidence, { ...expected, route: evidence.route })
  assert.equal(evidence.route.found, true)
  return evidence.route.stations
}

async function exportAsset(slot, stations, plan) {
  const glb = await saveArtifact(directory, slot, await buildVent(stations))
  const chain = plan ? lineage(plan.stock_sha, plan.fit_sha, plan.evidence.sha) : lineage(glb.sha)
  return { glb, ...chain }
}

async function repair() {
  const expected = await repairInputs()
  const result = route(brief)
  const evidence = await saveArtifact(directory, 'repair', JSON.stringify({ ...expected, route: result }))
  return { ...expected, found: result.found, evidence }
}

async function inspect(original) {
  assert.ok(role === 'fit' || role === 'motion')
  let bytes = original
  let revision
  if (plans.length) {
    assert.equal(plans.length, 1)
    const [plan] = plans
    revision = { stock: original, stations: await selectedRoute(plan) }
    assert.deepEqual(asset, { glb: asset.glb, ...lineage(plan.stock_sha, plan.fit_sha, plan.evidence.sha) })
    bytes = await readArtifact(directory, 'revision', asset.glb)
  } else {
    assert.deepEqual(checks, [])
    assert.deepEqual(asset, stock)
  }
  const result = role === 'fit' ? await fit(bytes, brief) : await motion(bytes, brief, revision)
  const measurement = await saveArtifact(directory, phase + '/' + role, JSON.stringify(result))
  return { ...lineage(asset.stock_sha, asset.fit_sha, asset.route_sha), glb_sha: asset.glb.sha,
    role, passed: result.passed, reason: result.reason, measurement }
}

async function run() {
  if (command === 'export_stock') return exportAsset('stock')
  const original = await stockBytes()
  if (command === 'inspect') return inspect(original)
  if (command === 'repair') return repair()
  assert.equal(command, 'export_revision')
  return exportAsset('revision', await selectedRoute(input.plan), input.plan)
}

const result = await run()
const ref = result.glb ?? result.measurement ?? result.evidence
const bundle = JSON.stringify(result)
await writeFile(join(root, dirname(ref.path), 'bundle.json'), bundle, { flag: 'wx' })
await writeFile(target, bundle, { flag: 'wx' })
