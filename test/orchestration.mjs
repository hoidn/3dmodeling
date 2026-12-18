import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { buildProof } from '../src/build.js'
import { packageViewer } from '../src/package.js'

const python = process.env.ORCHESTRATOR_PYTHON
const cli = process.env.ORCHESTRATOR_CLI ?? (python || 'orchestrator')
const prefix = python && !process.env.ORCHESTRATOR_CLI ? ['-m', 'orchestrator'] : []
const exec = promisify(execFile)
const workflow = 'workflows/doorway.orc'
const boundaries = ['--command-boundaries-file', 'workflows/commands.json']
const script = resolve('workflows/check.mjs')
const reportFile = 'build-report.json'
const runIdPattern = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
const saveJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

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

async function reportRun(state, { expectedId, pending } = {}) {
  const entries = await readdir(state, { withFileTypes: true }).catch((error) => {
    if (!pending || error.code !== 'ENOENT') throw error
    return []
  })
  const directories = entries.filter((entry) => entry.isDirectory())
  assert.ok(directories.length <= 1, 'Multiple run directories in ' + state)
  const [directory] = directories
  if (pending && !directory) return
  assert.ok(directory, 'Missing run directory in ' + state)
  const id = directory.name
  assert.match(id, runIdPattern)
  if (expectedId) assert.equal(id, expectedId, 'Unexpected run directory in ' + state)

  const result = await orc(['report', '--runs-root', state, '--run-id', id, '--format', 'json'], pending ? 5000 : 60000)
  if (pending && result.code !== 0) return
  const trace = JSON.parse(successful(result))
  assert.equal(trace.run.run_id, id, 'Report returned a different run ID')
  assert.equal(resolve(trace.run.run_root), resolve(state, id), 'Report returned a different run directory')
  return trace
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
    assert.equal(sha256(bytes), asset.sha256)
  }
  return report
}

function reportFields(report, reportPath) {
  return {
    passed: report.passed,
    door_open: report.doorOpen,
    wall_solid: report.wallSolid,
    render_triangles: report.exports.environment.triangles,
    report_path: reportPath,
  }
}

async function verifyBundle(trace, step, reportPath) {
  const bytes = await readFile(join(trace.run.run_root, step.result_path))
  const bundle = JSON.parse(bytes)
  const digest = 'sha256:' + sha256(bytes)
  assert.equal(bundle.report_path, reportPath)
  assert.deepEqual(await readJson(join(dirname(dirname(reportPath)), 'mesh-check.json')), bundle)
  if (step.status === 'completed') {
    assert.equal(step.result_digest, digest, 'Committed result digest differs from its bundle')
    assert.deepEqual(step.value, bundle)
  }
  return { bundle, digest }
}

async function verifyCommittedReport(trace, step, fixture, variant) {
  assert.equal(step.status, 'completed')
  await verifyBundle(trace, step, step.value.report_path)
  const report = await verifyReport(step.value, fixture, variant)
  assert.deepEqual(step.value, reportFields(report, step.value.report_path))
  return report
}

function verifyOmission(bundle, report) {
  const expected = reportFields(report, bundle.report_path)
  const omitted = Object.keys(expected).filter((field) => !Object.hasOwn(bundle, field))
  assert.deepEqual(omitted, ['door_open'], 'Rejected result must omit only the door_open field')
  const [field] = omitted
  delete expected[field]
  assert.deepEqual(bundle, expected)
  return field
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
  const trace = await reportRun(state)
  assert.equal(trace.run.status, 'completed')
  assert.equal(trace.steps.length, 2)
  const initialStep = trace.steps.find(({ identity }) => identity === 'workflow:doorway::repair / initial')
  const rebuiltStep = trace.steps.find(({ identity }) => identity === 'workflow:doorway::repair / else / rebuilt')
  assert.ok(initialStep && rebuiltStep, 'Expected initial and rebuilt repair steps')
  const initial = initialStep.value
  const repaired = rebuiltStep.value
  assert.deepEqual(trace.run.workflow_outputs, [initial, repaired])
  assert.notEqual(initial.report_path, repaired.report_path)
  const sealedReport = await verifyCommittedReport(trace, initialStep, 'centered', 'sealed')
  const rebuiltReport = await verifyCommittedReport(trace, rebuiltStep, 'centered', 'clean')
  assert.equal(initial.passed, false)
  assert.equal(initial.door_open, false)
  assert.equal(initial.wall_solid, true)
  assert.equal(repaired.passed, true)
  await saveJson(join(root, 'repair-report.json'), trace)
  return { trace, reports: [sealedReport, rebuiltReport] }
}

async function waitForSibling(state, run, centered, offset) {
  const until = Date.now() + 20000
  while (Date.now() < until) {
    const trace = await reportRun(state, { pending: true })
    if (trace) {
      const sibling = trace.steps.find(({ call }) => call?.workspace === centered)
      const pending = trace.steps.find(({ call }) => call?.workspace === offset)
      if (sibling?.status === 'completed' && pending?.status === 'running') return trace
    }
    if (run.exitCode !== null || run.signalCode !== null) break
    await delay(200)
  }
  throw new Error('The public report did not show the centered result committed before fault injection')
}

function recoverySteps(trace, directory) {
  assert.equal(trace.steps.length, 2)
  const centered = trace.steps.find(({ call }) => call?.workspace === join(directory, 'centered'))
  const offset = trace.steps.find(({ call }) => call?.workspace === join(directory, 'offset'))
  assert.ok(centered?.identity && offset?.identity, 'Expected centered and offset recovery steps')
  assert.notEqual(centered.identity, offset.identity)
  return [centered, offset]
}

async function recovery(root) {
  const { directory, state, args } = await runArgs(root, 'recovery')
  const centered = join(directory, 'centered')
  const offset = join(directory, 'offset')
  await Promise.all([mkdir(centered), mkdir(offset)])
  const invocation = exec(cli, [...prefix, ...args], { timeout: 45000, maxBuffer: 2 ** 20 })
  const completion = invocation.then((result) => ({ ...result, code: 0 }), (error) => error)
  let witness
  let centeredDigest
  let rejected
  try {
    witness = await waitForSibling(state, invocation.child, centered, offset)
    const [sibling, pending] = recoverySteps(witness, directory)
    assert.equal(sibling.attempt, 1)
    assert.equal(pending.attempt, 1)
    const verified = await verifyBundle(witness, sibling, sibling.value.report_path)
    centeredDigest = verified.digest
    await saveJson(join(root, 'recovery-before-fault.json'), witness)
    await writeFile(join(offset, 'sibling-committed'), witness.run.run_id, { flag: 'wx' })
    rejected = await completion
  } finally {
    // The waiting check has its own deadline, so let the CLI reap it on a failed poll.
    await completion
  }
  assert.equal(rejected.code, 1, rejected.stdout + rejected.stderr)
  const id = witness.run.run_id
  const failed = await reportRun(state, { expectedId: id })
  await saveJson(join(root, 'recovery-failed.json'), failed)
  assert.equal(failed.run.status, 'failed')
  assert.match(failed.run.error.message, /^json_pointer_not_found:/)
  const [centeredStep, offsetStep] = recoverySteps(failed, directory)
  assert.equal(offsetStep.status, 'failed')
  assert.equal(centeredStep.attempt, 1)
  assert.equal(offsetStep.attempt, 1)
  const centeredBefore = await attempts(centered)
  const offsetBefore = await attempts(offset)
  assert.equal(centeredBefore.length, 1)
  assert.equal(offsetBefore.length, 1)
  const [centeredFirst] = centeredBefore
  const [offsetFirst] = offsetBefore
  const { bundle: incomplete } = await verifyBundle(failed, offsetStep, join(offset, offsetFirst, 'mesh', reportFile))
  const incompleteReport = await verifyReport(incomplete, 'offset', 'clean')
  verifyOmission(incomplete, incompleteReport)
  assert.equal(centeredStep.value.report_path, join(centered, centeredFirst, 'mesh', reportFile))
  const centeredReport = await verifyCommittedReport(failed, centeredStep, 'centered', 'clean')

  const resume = ['resume', id, '--state-dir', state]
  successful(await orc(resume))
  const replayed = await reportRun(state, { expectedId: id })
  await saveJson(join(root, 'recovery-resumed.json'), replayed)
  assert.equal(replayed.run.status, 'completed')
  assert.deepEqual(replayed.run.bound_inputs, failed.run.bound_inputs)
  const [unchanged, retried] = recoverySteps(replayed, directory)
  assert.equal(unchanged.attempt, 1)
  assert.deepEqual(unchanged.value, centeredStep.value)
  assert.deepEqual(await verifyCommittedReport(replayed, unchanged, 'centered', 'clean'), centeredReport)
  assert.equal(retried.attempt, 2)
  assert.deepEqual(await attempts(centered), [centeredFirst])
  const offsetAttempts = await attempts(offset)
  assert.equal(offsetAttempts.length, 2)
  const offsetSecond = offsetAttempts.find((attempt) => attempt !== offsetFirst)
  assert.equal(retried.value.report_path, join(offset, offsetSecond, 'mesh', reportFile))
  const offsetReport = await verifyCommittedReport(replayed, retried, 'offset', 'clean')
  assert.deepEqual(incompleteReport, offsetReport, 'Offset measurements differ after resume')
  assert.ok(replayed.run.workflow_outputs.every(({ passed }) => passed))
  assert.deepEqual(replayed.run.workflow_outputs, [unchanged.value, retried.value])
  const { bundle: retained } = await verifyBundle(failed, offsetStep, incomplete.report_path)
  assert.deepEqual(retained, incomplete)
  assert.deepEqual(await verifyReport(retained, 'offset', 'clean'), incompleteReport)
  console.log('Replayed run ' + id + ' with ' + [cli, ...prefix, ...resume].map(shellArg).join(' '))
  return {
    directory, witness, failed, replayed, centeredDigest, incomplete, incompleteReport,
    reports: [centeredReport, offsetReport],
  }
}

function shellArg(arg) {
  return /^[\w./-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\\''") + "'"
}

async function makeReceipt(repair, recovery, manifest) {
  const { directory, witness, failed, replayed, centeredDigest, incomplete, incompleteReport } = recovery
  const workflowChecksum = 'sha256:' + sha256(await readFile(workflow))
  const repairId = repair.trace.run.run_id
  const recoveryId = witness.run.run_id
  for (const id of [repairId, recoveryId]) assert.match(id, runIdPattern)
  assert.notEqual(repairId, recoveryId, 'Repair and recovery must be different runs')
  for (const trace of [repair.trace, witness, failed, replayed]) {
    assert.equal(trace.run.workflow_checksum, workflowChecksum, 'Run checksum differs from doorway.orc')
  }
  for (const trace of [failed, replayed]) {
    assert.equal(trace.run.run_id, recoveryId, 'Recovery run ID changed')
  }

  const [sibling, pending] = recoverySteps(witness, directory)
  const [centered, rejected] = recoverySteps(failed, directory)
  const [retained, retried] = recoverySteps(replayed, directory)
  for (const step of [sibling, centered, retained]) {
    assert.equal(step.identity, sibling.identity, 'Centered step identity changed')
    assert.equal(step.result_digest, centeredDigest, 'Centered result digest changed or is missing')
  }
  for (const step of [rejected, retried]) {
    assert.equal(step.identity, pending.identity, 'Offset step identity changed')
  }
  const omittedField = verifyOmission(incomplete, incompleteReport)
  for (const report of [...repair.reports, ...recovery.reports]) {
    const { fixture, variant } = report
    const proofCase = manifest.cases.find((entry) => entry.fixture === fixture && entry.variant === variant)
    assert.ok(proofCase, 'Missing proof case ' + fixture + '/' + variant)
    assert.deepEqual(report, proofCase.report, 'Workflow report differs from proof for ' + fixture + '/' + variant)
  }
  const [sealed, rebuilt] = repair.reports
  assert.equal(sealed.exports.environment.sha256, rebuilt.exports.environment.sha256)
  assert.notEqual(sealed.exports.collision.sha256, rebuilt.exports.collision.sha256)

  return {
    workflowChecksum,
    repair: {
      runId: repairId,
      cases: repair.reports.map(({ fixture, variant, passed, doorOpen, wallSolid }) =>
        ({ fixture, variant, passed, doorOpen, wallSolid })),
    },
    recovery: {
      runId: recoveryId,
      omittedField,
      rows: [
        {
          fixture: 'centered',
          before: { status: centered.status, attempt: centered.attempt, resultDigest: centered.result_digest },
          after: { status: retained.status, attempt: retained.attempt, resultDigest: retained.result_digest },
        },
        {
          fixture: 'offset',
          before: { status: rejected.status, attempt: rejected.attempt },
          after: { status: retried.status, attempt: retried.attempt },
        },
      ],
    },
  }
}

async function verifyReceiptRejections(repairRun, recoveryRun, manifest, viewer) {
  const wrongRun = structuredClone(recoveryRun)
  wrongRun.replayed.run.run_id += '-changed'
  await assert.rejects(makeReceipt(repairRun, wrongRun, manifest), /Recovery run ID changed/)

  const wrongDigest = structuredClone(recoveryRun)
  const [retained] = recoverySteps(wrongDigest.replayed, wrongDigest.directory)
  delete retained.result_digest
  await assert.rejects(makeReceipt(repairRun, wrongDigest, manifest), /Centered result digest/)
  retained.result_digest = 'sha256:' + '0'.repeat(64)
  await assert.rejects(makeReceipt(repairRun, wrongDigest, manifest), /Centered result digest/)

  const wrongMesh = structuredClone(manifest)
  wrongMesh.cases.find(({ fixture, variant }) => fixture === 'offset' && variant === 'clean')
    .report.exports.environment.sha256 = '0'.repeat(64)
  await assert.rejects(makeReceipt(repairRun, recoveryRun, wrongMesh), /Workflow report differs from proof/)
  await assert.rejects(access(viewer), { code: 'ENOENT' })
}

async function verifyPackagedReceipt(root, viewer) {
  const html = await readFile(viewer, 'utf8')
  const [, json] = html.match(/<script id="doorway-data" type="application\/json">([^<]+)<\/script>/)
  const { cases, receipt } = JSON.parse(json)
  const [repairTrace, witness, failed, replayed] = await Promise.all(
    ['repair-report', 'recovery-before-fault', 'recovery-failed', 'recovery-resumed']
      .map((name) => readJson(join(root, name + '.json'))))
  const [initial, rebuilt] = repairTrace.run.workflow_outputs
  const directory = join(root, 'recovery')
  const [sibling] = recoverySteps(witness, directory)
  const [centered, offset] = recoverySteps(failed, directory)
  const [retained, retried] = recoverySteps(replayed, directory)
  assert.equal(sibling.result_digest, centered.result_digest)
  const incomplete = await readJson(join(failed.run.run_root, offset.result_path))
  const [omittedField] = Object.keys(retried.value).filter((field) => !Object.hasOwn(incomplete, field))
  assert.deepEqual(receipt, {
    workflowChecksum: repairTrace.run.workflow_checksum,
    repair: {
      runId: repairTrace.run.run_id,
      cases: [
        {
          fixture: 'centered', variant: 'sealed',
          passed: initial.passed, doorOpen: initial.door_open, wallSolid: initial.wall_solid,
        },
        {
          fixture: 'centered', variant: 'clean',
          passed: rebuilt.passed, doorOpen: rebuilt.door_open, wallSolid: rebuilt.wall_solid,
        },
      ],
    },
    recovery: {
      runId: failed.run.run_id,
      omittedField,
      rows: [
        {
          fixture: 'centered',
          before: { status: centered.status, attempt: centered.attempt, resultDigest: centered.result_digest },
          after: { status: retained.status, attempt: retained.attempt, resultDigest: retained.result_digest },
        },
        {
          fixture: 'offset',
          before: { status: offset.status, attempt: offset.attempt },
          after: { status: retried.status, attempt: retried.attempt },
        },
      ],
    },
  })
  for (const { report_path } of [initial, rebuilt, centered.value, retried.value]) {
    const report = await readJson(report_path)
    const entry = cases.find(({ fixture, variant }) => fixture === report.fixture && variant === report.variant)
    assert.deepEqual(entry.report, report)
  }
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
const repairRun = await repair(root)
const recoveryRun = await recovery(root)
const proof = join(root, 'proof')
const manifest = await buildProof(proof)
export const viewerPath = join(root, 'index.html')
await verifyReceiptRejections(repairRun, recoveryRun, manifest, viewerPath)
const receipt = await makeReceipt(repairRun, recoveryRun, manifest)
await packageViewer(proof, viewerPath, receipt)
await verifyPackagedReceipt(root, viewerPath)
console.log('Verified typed repair and recovery in ' + root)
console.log('Open ' + viewerPath)
