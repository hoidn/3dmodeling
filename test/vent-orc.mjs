import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { record, resume } from '../src/vent/record.js'
import { readArtifact } from '../src/vent/artifacts.js'

const json = async (path) => JSON.parse(await readFile(path))
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n')
const manifest = 'workflows/vent/commands.json'
const source = 'workflows/vent/vent.orc'
const twin = await json('examples/vent/twin.json')
await mkdir('runs/vent', { recursive: true })
const root = await mkdtemp('runs/vent/orc-')
console.log('CLI evidence in ' + root)

async function compilerRejection() {
  const text = await readFile(source, 'utf8')
  const broken = text.replace('check.passed', 'check.misspelled')
  assert.notEqual(broken, text)
  const path = join(root, 'vent.orc')
  await writeFile(path, broken)
  const { ORCHESTRATOR_CLI: cli, ORCHESTRATOR_PYTHON: python } = process.env
  const prefix = python && !cli ? ['-m', 'orchestrator'] : []
  await assert.rejects(promisify(execFile)(cli ?? (python || 'orchestrator'), [...prefix, 'compile', path,
    '--entry-workflow', 'vent::build', '--source-root', root, '--command-boundaries-file', manifest,
    '--diagnostics-json']), (error) => {
    assert.match(error.stdout, /record_field_unknown/)
    assert.match(error.stdout, /misspelled/)
    return true
  })
}

function checkOutcome(trace, decision, reason, effects) {
  assert.equal(trace.run.status, 'completed')
  assert.equal(trace.steps.length, effects)
  assert.ok(trace.steps.every((step) => step.status === 'completed'))
  const outcome = trace.run.workflow_outputs
  assert.equal(outcome.decision, decision)
  assert.equal(outcome.reason, reason)
  const { stock, revisions, checks, rechecks, plans, released_sha } = outcome
  assert.deepEqual(checks.map((c) => c.role), ['fit', 'motion'])
  assert.equal(plans.length, effects > 3 ? 1 : 0)
  assert.equal(revisions.length, effects === 7 ? 1 : 0)
  assert.deepEqual(rechecks.map((c) => c.role), effects === 7 ? ['fit', 'motion'] : [])
  assert.equal(released_sha, decision === 'release' ? (revisions[0] ?? stock).glb.sha : '')
  assert.deepEqual(trace.steps.map((s) => s.call.command).sort(),
    ['export_stock', 'inspect', 'inspect', 'repair', 'export_revision', 'inspect', 'inspect'].slice(0, effects).sort())
  return outcome
}

async function repeat(name, brief) {
  const evidence = []
  for (const suffix of ['a', 'b']) {
    const directory = join(root, name + '-' + suffix)
    const trace = await record(directory, brief)
    const result = checkOutcome(trace, 'release', 'revision-pass', 7)
    const { stock, checks, rechecks, revisions, plans } = result
    assert.equal(checks[0].reason, 'violation')
    assert.ok(checks[1].passed && rechecks.every((check) => check.passed))
    const measurements = []
    for (const [phase, pair] of [['stock', checks], ['revision', rechecks]]) {
      for (const check of pair) {
        measurements.push(JSON.parse(await readArtifact(directory, phase + '/' + check.role, check.measurement)))
      }
    }
    assert.equal(plans[0].fit_sha, checks[0].measurement.sha)
    assert.equal(revisions[0].route_sha, plans[0].evidence.sha)
    const plan = JSON.parse(await readArtifact(directory, 'repair', plans[0].evidence))
    evidence.push({ stock: await readArtifact(directory, 'stock', stock.glb),
      revision: await readArtifact(directory, 'revision', revisions[0].glb), measurements, plan })
    console.log(name, trace.run.run_id, result.released_sha)
  }
  assert.deepEqual(evidence[0], evidence[1])
  return evidence[0]
}

async function stockAndRevisions() {
  const directory = join(root, 'clear')
  const clear = await record(directory, await json('examples/vent/clear.json'))
  const stock = checkOutcome(clear, 'release', 'stock-pass', 3).stock
  const unchanged = await resume(directory)
  assert.deepEqual(unchanged.steps, clear.steps)
  const narrow = await record(join(root, 'narrow'), await json('examples/vent/narrow.json'))
  assert.equal(checkOutcome(narrow, 'hold', 'route-exhausted', 4).stock.glb.sha, stock.glb.sha)
  const original = await repeat('twin', twin)
  const edited = structuredClone(twin)
  edited.studs[0].angle = 12
  const shifted = await repeat('edited', edited)
  assert.deepEqual(original.stock, await readArtifact(directory, 'stock', stock.glb))
  assert.deepEqual(original.stock, shifted.stock)
  assert.notDeepEqual(original.measurements[0].metrics.firstContact, shifted.measurements[0].metrics.firstContact)
  assert.notDeepEqual(original.plan.route.stations, shifted.plan.route.stations)
  assert.notDeepEqual(original.revision, shifted.revision)
  await assert.rejects(readArtifact(directory, 'revision', stock.glb))
  const attempt = dirname(stock.glb.path)
  await assert.rejects(readArtifact(directory, 'stock', { ...stock.glb, path: attempt + '/x/../vent.glb' }))
  await rename(attempt, attempt + '-moved')
  await symlink(resolve(attempt + '-moved'), attempt)
  await assert.rejects(readArtifact(directory, 'stock', stock.glb))
  await assert.rejects(resume(directory), /no links/)
  await unlink(attempt)
  await rename(attempt + '-moved', attempt)
}

async function privateConfiguration() {
  const fixture = join(root, 'fixture')
  const config = await json(manifest)
  const files = [...config.shared_closure, source, 'src/vent/record.js', 'test/vent-fault.mjs', 'test/vent-mutations.mjs']
  for (const path of files) {
    const copy = join(fixture, path)
    await mkdir(dirname(copy), { recursive: true })
    await copyFile(path, copy)
  }
  const wrapped = 'workflows/vent/wrapped.mjs'
  await rename(join(fixture, 'workflows/vent/tool.mjs'), join(fixture, wrapped))
  await writeFile(join(fixture, 'workflows/vent/tool.mjs'), "import '../../test/vent-fault.mjs'\n")
  config.shared_closure.push(wrapped, 'test/vent-fault.mjs', 'test/vent-mutations.mjs')
  await save(join(fixture, manifest), config)
  return fixture
}

async function negativeCases({ record, report }) {
  const held = await record('runs/vent/straight', twin)
  const rejected = checkOutcome(held, 'hold', 'revision-failed', 7)
  assert.equal(rejected.revisions[0].glb.sha, rejected.stock.glb.sha)
  assert.ok(rejected.rechecks.every((check) => !check.passed))
  const shifted = checkOutcome(await record('runs/vent/pivot', twin), 'hold', 'failed-premise', 3)
  assert.equal(shifted.checks[0].reason, 'failed-premise')
  assert.equal((await json(shifted.checks[0].measurement.path)).metrics.premise.code, 'pivot')
  assert.equal(shifted.checks[1].passed, false)
  const quality = checkOutcome(await record('runs/vent/quality', twin), 'hold', 'stock-quality', 3)
  assert.deepEqual(quality.checks.map((check) => check.reason), ['violation', 'motion-quality'])
  const identity = 'runs/vent/identity'
  await assert.rejects(record(identity, twin), /identity-mismatch/)
  checkOutcome(await report(identity), 'invalid', 'identity-mismatch', 3)
  for (const name of ['truncated', 'substitute']) {
    const directory = 'runs/vent/' + name
    await assert.rejects(record(directory, twin), { code: 1 })
    const trace = await report(directory)
    assert.equal(trace.run.status, 'failed')
    assert.ok(!trace.run.workflow_outputs)
    const failed = trace.steps.find((s) => s.status === 'failed')
    assert.equal(failed.call.command, name === 'truncated' ? 'inspect' : 'export_revision')
    if (name === 'substitute') {
      const stderr = join(trace.run.run_root, dirname(failed.result_path), 'stderr.txt')
      assert.match(await readFile(stderr, 'utf8'), /Artifact digest mismatch/)
      assert.deepEqual(await attempts(join(directory, 'revision')), [])
    }
  }
}

const attempts = async (slot) => (await readdir(slot)).filter((file) => file.startsWith('attempt-'))
const retry = 'runs/vent/retry'
const step = (trace, role) => trace.steps.find((s) => s.call.workspace === join(retry, 'revision', role))

async function waitForFit(report, completion) {
  const until = Date.now() + 30000
  while (Date.now() < until) {
    const launch = await json(join(retry, 'launch.json')).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (launch?.runId) {
      const trace = await report(retry)
      if (step(trace, 'fit')?.status === 'completed' && step(trace, 'motion')?.status === 'running') return trace
    }
    if (await Promise.race([completion, delay(150)])) break
  }
  throw new Error('No committed sibling during revised Motion')
}

async function recovery({ record, resume, report }) {
  const completion = record(retry, twin).then(() => assert.fail('Expected CLI rejection'), (error) => error)
  const before = await waitForFit(report, completion)
  await save('before.json', before)
  const slot = join(retry, 'revision/motion')
  await writeFile(join(slot, 'fit-committed'), before.run.run_id, { flag: 'wx' })
  assert.equal((await completion).code, 1)
  const failed = await report(retry)
  await save('failed.json', failed)
  assert.equal(failed.run.status, 'failed')
  assert.match(failed.run.error.message, /^json_pointer_not_found:/)
  assert.equal(step(failed, 'motion').status, 'failed')
  const bundle = join(failed.run.run_root, step(failed, 'motion').result_path)
  const incomplete = await readFile(bundle)
  const omitted = JSON.parse(incomplete)
  assert.ok(!Object.hasOwn(omitted, 'passed'))
  assert.deepEqual(await readFile(join(dirname(omitted.measurement.path), 'bundle.json')), incomplete)
  assert.equal((await json(omitted.measurement.path)).passed, true)
  const sibling = step(before, 'fit')
  assert.match(sibling.result_digest, /^sha256:[0-9a-f]{64}$/)
  for (const [file, expected] of [
    [join(retry, 'inputs.json'), /Changed launch inputs/],
    [sibling.value.measurement.path, /digest/],
    [join(failed.run.run_root, sibling.result_path), /runtime result digest/],
    ['src/vent/brief.js', /Changed vent launch/],
  ]) {
    const bytes = await readFile(file)
    try {
      await writeFile(file, '{}')
      await assert.rejects(resume(retry), expected)
    } finally {
      await writeFile(file, bytes)
    }
  }
  const file = join(retry, 'launch.json')
  const launch = await json(file)
  await save(file, { ...launch, runId: 'wrong-run' })
  await assert.rejects(resume(retry), /Unexpected run ID/)
  assert.equal((await json(file)).runId, 'wrong-run')
  const unbound = { ...launch, runId: null }
  await save(file, { ...unbound, programDigest: 'different' })
  await assert.rejects(resume(retry), /Changed vent launch/)
  assert.equal((await json(file)).runId, null)
  await save(file, unbound)
  await save(file + '.tmp', launch)
  await assert.rejects(report(retry), /No bound vent run/)
  const resumed = await resume(retry)
  assert.deepEqual(await json(file), launch)
  await save('resumed.json', resumed)
  checkOutcome(resumed, 'release', 'revision-pass', 7)
  for (const trace of [before, failed, resumed]) {
    assert.equal(trace.run.run_id, before.run.run_id)
    assert.equal(step(trace, 'fit').identity, sibling.identity)
    assert.equal(step(trace, 'fit').attempt, 1)
    assert.equal(step(trace, 'motion').identity, step(before, 'motion').identity)
    assert.equal(step(trace, 'fit').result_digest, sibling.result_digest)
    assert.equal(step(trace, 'motion').attempt, trace === resumed ? 2 : 1)
  }
  const result = step(resumed, 'motion').value
  assert.deepEqual(result, { ...omitted, passed: true, measurement: { ...omitted.measurement, path: result.measurement.path } })
  assert.notEqual(result.measurement.path, omitted.measurement.path)
  assert.deepEqual(await readFile(bundle), incomplete)
  assert.equal((await attempts(slot)).length, 2)
  assert.equal((await attempts(join(retry, 'revision/fit'))).length, 1)
  assert.equal(resumed.steps.filter((s) => s.attempt !== 1).length, 1)
  console.log('Revised Motion retried alone', resumed.run.run_id)
}

await compilerRejection()
await stockAndRevisions()
const checkout = process.cwd()
try {
  process.chdir(await privateConfiguration())
  const launcher = await import(pathToFileURL(resolve('src/vent/record.js')))
  await negativeCases(launcher)
  await recovery(launcher)
} finally {
  process.chdir(checkout)
}
console.log('Verified vent workflow, negative controls and recovery under ' + root)
