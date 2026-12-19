import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { prepare } from '../src/shared/workspace.js'
import { root as checkout, sha256 } from '../src/vent/artifacts.js'
import { controlPoints } from './shared-controls.mjs'

const exec = promisify(execFile)
const roles = ['east', 'west', 'motion']
const proposal = (pairs) => ({ points: pairs.map(([s, h]) => ({ s, h })) })

async function fixture(t, options) {
  const { root, job, state } = await prepare(options)
  t.after(() => rm(root, { recursive: true, force: true }))
  let ordinal = 0
  async function command(name, inputs = {}, options = {}) {
    const id = String(++ordinal)
    const input = join(state, 'input', id, 'inputs.json')
    const output = join(state, 'output', id, 'result.json')
    await mkdir(dirname(input), { recursive: true })
    await mkdir(dirname(output), { recursive: true })
    await writeFile(input, JSON.stringify({ job, ...inputs }))
    if (options.occupied) await writeFile(output, 'partial attempt')
    const cwd = options.cwd ?? (name === 'inspect'
      ? join(root, 'artifacts', inputs.asset.round, inputs.role) : root)
    const document = options.document ?? input
    const bundle = options.bundle ?? output
    const locator = (path) => options.relative && path.startsWith(root + '/') ? path.slice(root.length + 1) : path
    await exec(process.execPath, [job.script, name, locator(document)], {
      cwd, env: { ORCHESTRATOR_OUTPUT_BUNDLE_PATH: locator(bundle) },
    })
    return JSON.parse(await readFile(output))
  }
  function inspect(asset, stock = asset, forms = [], proposals = []) {
    return Promise.all(roles.map((role) => command('inspect', { role, asset, stock, forms, proposals },
      { relative: true })))
  }
  return { root, state, job, command, inspect }
}

test('private staging keeps only the command closure and optional workflow sources', async (t) => {
  const { root, job, state } = await fixture(t)
  assert.ok(!root.startsWith(checkout + '/'))
  assert.equal((await stat(root)).mode & 0o777, 0o700)
  assert.equal(state, join(root, 'state'))
  assert.equal(job.script, join(root, 'workflows/shared/tool.mjs'))
  const manifest = JSON.parse(await readFile(join(root, 'workflows/shared/commands.json')))
  assert.deepEqual(Object.keys(manifest.commands).sort(), ['attest', 'form', 'inspect', 'stock'])
  for (const binding of Object.values(manifest.commands)) {
    assert.equal(binding.frozen, true)
    assert.deepEqual(binding.stable_command, ['node'])
  }
  assert.deepEqual((await readdir(root)).sort(),
    ['artifacts', 'node_modules', 'package-lock.json', 'package.json', 'src', 'state', 'workflows'])
  assert.deepEqual((await readdir(join(root, 'node_modules'))).sort(), ['gltf-validator', 'three'])
  assert.deepEqual((await readdir(join(root, 'src'))).sort(), ['shared', 'vent'])

  const live = await fixture(t, { live: true })
  const { stdout } = await exec('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: live.root })
  assert.equal(stdout, '')
  await assert.rejects(exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: live.root }))
})

test('stock, first and revision measure the same part within each round', async (t) => {
  const { root, command, inspect } = await fixture(t)
  await assert.rejects(command('stock', {}, { occupied: true }), /EEXIST/)
  const stock = await command('stock')
  const again = await command('stock')
  assert.notEqual(stock.glb.path, again.glb.path)
  assert.equal(stock.stock_sha, stock.glb.sha)
  assert.deepEqual(await readFile(join(root, stock.glb.path)), await readFile(join(root, again.glb.path)))
  assert.equal((await readdir(join(root, 'artifacts/stock'))).filter((file) => file.startsWith('attempt-')).length, 3)

  const checks = await inspect(stock)
  assert.deepEqual(checks.map(({ role, glb_sha, summary }) => [role, glb_sha, summary.reason]),
    roles.map((role, index) => [role, stock.glb.sha, index === 2 ? 'pass' : 'violation']))
  assert.notEqual(checks[0].summary.mounts[0].angle_deg, checks[1].summary.mounts[0].angle_deg)
  assert.equal(checks[2].summary.lifts_mm.length, 6)

  const input = { round: 'first', stock, previous: stock, checks }
  const rejected = await command('form', { ...input, proposal: proposal([[150, 54]]) })
  assert.deepEqual(rejected, { variant: 'REJECTED', reason: 'invalid-proposal' })
  assert.ok(!(await readdir(join(root, 'artifacts/first'))).some((file) => file.startsWith('attempt-')))

  const east = proposal(controlPoints.east)
  const first = await command('form', { ...input, proposal: east })
  const firstChecks = await inspect(first.asset, stock, [first], [east])
  assert.deepEqual(firstChecks.map(({ summary }) => summary.passed), [true, false, true])
  const both = proposal(controlPoints.both)
  const revision = await command('form', {
    round: 'revision', stock, previous: first.asset, checks: firstChecks, proposal: both,
  })
  const secondChecks = await inspect(revision.asset, stock, [first, revision], [east, both])
  assert.deepEqual(secondChecks.map(({ summary }) => summary.passed), [true, true, true])
  assert.notDeepEqual(secondChecks[2].summary, checks[2].summary)
  const stations = JSON.parse(await readFile(join(root, revision.stations.path)))
  assert.deepEqual(stations.points, both.points)
  assert.deepEqual(stations.check_shas, firstChecks.map(({ measurement }) => measurement.sha))
  assert.deepEqual(stations.previous_glb, first.asset.glb)
  assert.equal(revision.asset.proposal_sha, sha256(JSON.stringify(both.points)))

  const repeated = await command('form', { ...input, proposal: east })
  assert.equal(repeated.asset.glb.sha, first.asset.glb.sha)
  assert.notEqual(repeated.asset.glb.path, first.asset.glb.path)
  await assert.rejects(command('inspect', {
    role: 'motion', asset: revision.asset, stock, forms: [repeated, revision], proposals: [east, both],
  }), /Bound stations mismatch/)
  await assert.rejects(command('inspect', {
    role: 'motion', asset: first.asset, stock: again, forms: [first], proposals: [east],
  }), /Bound stations mismatch/)
})

test('attest binds joined measurements to the export, role and projection', async (t) => {
  const { root, command, inspect } = await fixture(t)
  const asset = await command('stock')
  const checks = await inspect(asset)
  const [east, west, motion] = checks
  assert.equal(await command('attest', { asset, checks }), true)
  assert.equal(await command('attest', { asset: await command('stock'), checks }), false)
  assert.equal(await command('attest', { asset, checks: [
    { ...east, measurement: west.measurement }, { ...west, measurement: east.measurement }, motion,
  ] }), false)
  assert.equal(await command('attest', { asset, checks: [
    { ...east, summary: { ...east.summary, mounts: west.summary.mounts } }, west, motion,
  ] }), false)
  const path = join(root, asset.glb.path)
  await writeFile(path, 'changed')
  assert.equal(await command('attest', { asset, checks }), false)
  await rm(path)
  await assert.rejects(command('attest', { asset, checks }), /ENOENT/)
})

test('broken role, round, proposal, export and station evidence fail before publication', async (t) => {
  const { root, command, inspect } = await fixture(t)
  const stock = await command('stock')
  const checks = await inspect(stock)
  const straight = proposal([[120, 0]])
  const formInput = { round: 'first', stock, previous: stock, checks, proposal: straight }
  const [east, west, motion] = checks
  await assert.rejects(command('form', { ...formInput, checks: [
    { ...east, measurement: west.measurement }, { ...west, measurement: east.measurement }, motion,
  ] }), /Unexpected evidence path/)
  const sameBytes = await command('stock')
  assert.equal(sameBytes.glb.sha, stock.glb.sha)
  await assert.rejects(command('form', { ...formInput, stock: sameBytes, previous: sameBytes }),
    /Measurement lineage mismatch/)
  const first = await command('form', formInput)
  assert.equal(first.asset.glb.sha, stock.glb.sha)
  const firstChecks = await inspect(first.asset, stock, [first], [straight])
  await assert.rejects(command('form', {
    round: 'revision', stock, previous: first.asset, proposal: straight,
    checks: [{ ...firstChecks[0], measurement: east.measurement }, ...firstChecks.slice(1)],
  }), /Unexpected evidence path/)
  const changedSummary = { ...east.summary, reason: 'clear' }
  await assert.rejects(command('form', {
    ...formInput, checks: [{ ...east, summary: changedSummary }, west, motion],
  }), /Check evidence mismatch/)
  const inspectInput = { role: 'motion', asset: first.asset, stock, forms: [first], proposals: [straight] }
  await assert.rejects(command('inspect', { ...inspectInput, proposals: [proposal([[130, 0]])] }), /Proposal digest mismatch/)
  await assert.rejects(command('inspect', {
    ...inspectInput, stock: { ...stock, glb: { ...stock.glb, sha: '0'.repeat(64) }, stock_sha: '0'.repeat(64) },
  }), /Evidence digest mismatch/)
  const glbPath = join(root, stock.glb.path)
  const bytes = await readFile(glbPath)
  await writeFile(glbPath, 'substitute bytes')
  await assert.rejects(command('inspect', inspectInput), /Evidence digest mismatch/)
  const changedSha = sha256('substitute bytes')
  const changedStock = { ...stock, stock_sha: changedSha, glb: { ...stock.glb, sha: changedSha } }
  await assert.rejects(command('inspect', { ...inspectInput, stock: changedStock }), /Saved stock mismatch/)
  await writeFile(glbPath, bytes)
  await writeFile(join(root, first.stations.path), '{}')
  await assert.rejects(command('inspect', inspectInput), /Evidence digest mismatch/)
})

test('commands require the bound workspace and refuse traversal or links', async (t) => {
  const { root, state, job, command } = await fixture(t)
  await assert.rejects(command('stock', { job: { ...job, recipe_sha: '0'.repeat(64) } }), /Job mismatch/)
  await assert.rejects(command('stock', {}, { cwd: state }), /Unexpected command workspace/)
  await assert.rejects(command('stock', {}, { document: state + '/../package.json' }), /Invalid runtime path/)
  await assert.rejects(command('stock', {}, { bundle: '/tmp/shared-bundle-outside.json' }), /Invalid runtime path/)
  const inputLink = join(state, 'input-link.json')
  await symlink(join(root, 'package.json'), inputLink)
  await assert.rejects(command('stock', {}, { document: inputLink }), /Expected regular file/)
  const outputLink = join(state, 'output-link')
  await symlink(root, outputLink)
  await assert.rejects(command('stock', {}, { bundle: join(outputLink, 'result.json') }), /Expected directory/)

  const stock = await command('stock')
  const inputs = { role: 'east', asset: stock, stock, forms: [], proposals: [] }
  const traversal = { ...stock, glb: { ...stock.glb, path: 'artifacts/../' + stock.glb.path } }
  await assert.rejects(command('inspect', { ...inputs, asset: traversal, stock: traversal }), /Unexpected evidence path/)
  const file = join(root, stock.glb.path)
  await rm(file)
  await symlink(join(root, 'package.json'), file)
  await assert.rejects(command('inspect', inputs), /Expected regular file/)
})
