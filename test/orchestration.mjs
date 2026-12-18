import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const python = process.env.ORCHESTRATOR_PYTHON
const cli = process.env.ORCHESTRATOR_CLI ?? (python || 'orchestrator')
const prefix = python && !process.env.ORCHESTRATOR_CLI ? ['-m', 'orchestrator'] : []
const exec = promisify(execFile)
const workflow = 'workflows/doorway.orc'
const boundaries = ['--command-boundaries-file', 'workflows/commands.json']
const script = resolve('workflows/check.mjs')
const reportFile = 'build-report.json'
const reportArgs = (state) => ['report', '--runs-root', state, '--format', 'json']
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
const saveJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n')

async function orc(args, timeout = 60000) {
  try {
    return { ...await exec(cli, [...prefix, ...args], { timeout, maxBuffer: 2 ** 20 }), code: 0 }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { stdout: error.stdout, stderr: error.stderr, code: error.code }
  }
}

function successful(result) {
  assert.equal(result.code, 0, result.stdout + result.stderr)
  return result.stdout
}

function entry(name, source = workflow) {
  return [source, '--entry-workflow', `doorway::${name}`, '--source-root', dirname(source), ...boundaries]
}

async function verifyReport(result, fixture, variant) {
  const report = await readJson(result.report_path)
  assert.equal(report.fixture, fixture)
  assert.equal(report.variant, variant)
  for (const asset of Object.values(report.exports)) {
    const bytes = await readFile(join(dirname(result.report_path), asset.file))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256)
  }
  assert.deepEqual(result, {
    passed: report.passed,
    door_open: report.doorOpen,
    wall_solid: report.wallSolid,
    render_triangles: report.exports.environment.triangles,
    report_path: result.report_path,
  })
  return report
}

async function verifyBundle(trace, step, reportPath) {
  const bundle = await readJson(join(trace.run.run_root, step.result_path))
  assert.equal(bundle.report_path, reportPath)
  assert.deepEqual(await readJson(join(dirname(dirname(reportPath)), 'mesh-check.json')), bundle)
  return bundle
}

async function runArgs(root, name) {
  const directory = join(root, name)
  await mkdir(directory)
  const state = join(directory, 'state')
  const input = join(directory, 'inputs.json')
  await saveJson(input, { script, evidence: directory })
  return { directory, state, args: ['run', ...entry(name), '--state-dir', state, '--input-file', input] }
}

async function attempts(directory) {
  return (await readdir(directory)).filter((name) => name.startsWith('attempt-')).sort()
}

async function repair(root) {
  const { state, args } = await runArgs(root, 'repair')
  successful(await orc(args))
  const trace = JSON.parse(successful(await orc(reportArgs(state))))
  assert.equal(trace.run.status, 'completed')
  const [initial, repaired] = trace.run.workflow_outputs
  assert.equal(trace.run.workflow_outputs.length, 2)
  assert.equal(trace.steps.length, 2)
  assert.ok(trace.steps.every(({ status }) => status === 'completed'))
  assert.deepEqual(trace.steps.map(({ value }) => value), [initial, repaired])
  assert.notEqual(initial.report_path, repaired.report_path)
  await verifyReport(initial, 'centered', 'sealed')
  await verifyReport(repaired, 'centered', 'clean')
  assert.equal(initial.passed, false)
  assert.equal(initial.door_open, false)
  assert.equal(initial.wall_solid, true)
  assert.equal(repaired.passed, true)
  await saveJson(join(root, 'repair-report.json'), trace)
}

async function waitForSibling(state, run, centered, offset) {
  const until = Date.now() + 20000
  while (Date.now() < until) {
    const report = await orc(reportArgs(state), 5000)
    if (report.code === 0) {
      const trace = JSON.parse(report.stdout)
      const sibling = trace.steps.find(({ call }) => call?.workspace === centered)
      const pending = trace.steps.find(({ call }) => call?.workspace === offset)
      if (sibling?.status === 'completed' && pending?.status === 'running') return trace
    }
    if (run.exitCode !== null || run.signalCode !== null) break
    await delay(200)
  }
  throw new Error('The public report did not show the centered result committed before fault injection')
}

async function recovery(root) {
  const { directory, state, args } = await runArgs(root, 'recovery')
  const centered = join(directory, 'centered')
  const offset = join(directory, 'offset')
  await Promise.all([mkdir(centered), mkdir(offset)])
  const invocation = exec(cli, [...prefix, ...args], { timeout: 45000, maxBuffer: 2 ** 20 })
  const completion = invocation.then((result) => ({ ...result, code: 0 }), (error) => error)
  let witness
  let rejected
  try {
    witness = await waitForSibling(state, invocation.child, centered, offset)
    await saveJson(join(root, 'recovery-before-fault.json'), witness)
    await writeFile(join(offset, 'sibling-committed'), witness.run.run_id, { flag: 'wx' })
    rejected = await completion
  } finally {
    // The waiting check has its own deadline, so let the CLI reap it on a failed poll.
    await completion
  }
  assert.equal(rejected.code, 1, rejected.stdout + rejected.stderr)
  const id = witness.run.run_id
  const failed = JSON.parse(successful(await orc([...reportArgs(state), '--run-id', id])))
  await saveJson(join(root, 'recovery-failed.json'), failed)
  assert.equal(failed.run.status, 'failed')
  assert.match(failed.run.error.message, /^json_pointer_not_found:/)
  const [centeredStep] = failed.steps.filter(({ status }) => status === 'completed')
  const [offsetStep] = failed.steps.filter(({ status }) => status === 'failed')
  assert.equal(failed.steps.length, 2)
  assert.equal(centeredStep.attempt, 1)
  assert.equal(offsetStep.attempt, 1)
  const centeredBefore = await attempts(centered)
  const offsetBefore = await attempts(offset)
  assert.equal(centeredBefore.length, 1)
  assert.equal(offsetBefore.length, 1)
  const [centeredFirst] = centeredBefore
  const [offsetFirst] = offsetBefore
  const incomplete = await verifyBundle(failed, offsetStep, join(offset, offsetFirst, 'mesh', reportFile))
  assert.equal(Object.hasOwn(incomplete, 'door_open'), false)
  const incompleteReport = await verifyReport({ ...incomplete, door_open: true }, 'offset', 'clean')
  assert.equal(centeredStep.value.report_path, join(centered, centeredFirst, 'mesh', reportFile))
  assert.deepEqual(await verifyBundle(failed, centeredStep, centeredStep.value.report_path), centeredStep.value)
  await verifyReport(centeredStep.value, 'centered', 'clean')

  const resume = ['resume', id, '--state-dir', state]
  successful(await orc(resume))
  const replayed = JSON.parse(successful(await orc([...reportArgs(state), '--run-id', id])))
  await saveJson(join(root, 'recovery-resumed.json'), replayed)
  assert.equal(replayed.run.status, 'completed')
  assert.equal(replayed.run.workflow_checksum, failed.run.workflow_checksum)
  assert.deepEqual(replayed.run.bound_inputs, failed.run.bound_inputs)
  assert.equal(replayed.steps.length, 2)
  const unchanged = replayed.steps.find(({ identity }) => identity === centeredStep.identity)
  assert.equal(unchanged.attempt, 1)
  assert.equal(unchanged.result_digest, centeredStep.result_digest)
  assert.deepEqual(unchanged.value, centeredStep.value)
  const retried = replayed.steps.find(({ identity }) => identity === offsetStep.identity)
  assert.equal(retried.attempt, 2)
  assert.equal(retried.status, 'completed')
  assert.deepEqual(await attempts(centered), [centeredFirst])
  const offsetAttempts = await attempts(offset)
  assert.equal(offsetAttempts.length, 2)
  const offsetSecond = offsetAttempts.find((attempt) => attempt !== offsetFirst)
  assert.equal(retried.value.report_path, join(offset, offsetSecond, 'mesh', reportFile))
  assert.deepEqual(await verifyBundle(replayed, retried, retried.value.report_path), retried.value)
  await verifyReport(retried.value, 'offset', 'clean')
  assert.ok(replayed.run.workflow_outputs.every(({ passed }) => passed))
  assert.deepEqual(replayed.run.workflow_outputs, [unchanged.value, retried.value])
  const retained = await verifyBundle(failed, offsetStep, incomplete.report_path)
  assert.deepEqual(retained, incomplete)
  assert.deepEqual(await verifyReport({ ...retained, door_open: true }, 'offset', 'clean'), incompleteReport)
  console.log('Replayed run ' + id + ' with ' + [cli, ...prefix, ...resume].map(shellArg).join(' '))
}

function shellArg(arg) {
  return /^[\w./-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'"
}

await mkdir('runs/doorway', { recursive: true })
const root = await mkdtemp('runs/doorway/orc-')
for (const name of ['repair', 'recovery']) successful(await orc(['compile', ...entry(name)]))
const broken = join(root, 'doorway.orc')
const source = await readFile(workflow, 'utf8')
const misspelled = source.replace('initial.passed', 'initial.triangles')
assert.notEqual(source, misspelled)
await writeFile(broken, misspelled)
const diagnostic = await orc(['compile', ...entry('repair', broken), '--diagnostics-json'])
assert.notEqual(diagnostic.code, 0)
assert.match(diagnostic.stdout + diagnostic.stderr, /record_field_unknown/)
assert.match(diagnostic.stdout + diagnostic.stderr, /triangles/)
await saveJson(join(root, 'compiler-rejection.json'), JSON.parse(diagnostic.stdout))
await repair(root)
await recovery(root)
console.log('Verified typed repair and recovery in ' + root)
