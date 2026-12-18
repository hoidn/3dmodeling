import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import files from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const readFile = files.readFile
const originalExec = childProcess.execFile
const exec = promisify(originalExec)
let transformReport = (trace) => trace
const substitutions = new Map()

// Patch reads inside this test process. The CLI still reads the original run authority.
files.readFile = async (path, ...options) => {
  if (substitutions.has(path)) return substitutions.get(path)
  return readFile(path, ...options)
}
childProcess.execFile = Object.assign((...args) => originalExec(...args), {
  [promisify.custom]: async (...args) => {
    const result = await exec(...args)
    if (!args[1].includes('report')) return result
    return { ...result, stdout: JSON.stringify(transformReport(JSON.parse(result.stdout))) }
  },
})
syncBuiltinESMExports()

const { verify } = await import('../src/vent/verify.js')
const { record, resume } = await import('../src/vent/record.js')
const { manifest, sha256, source } = await import('../src/vent/artifacts.js')
const json = async (path) => JSON.parse(await readFile(path))
const bytes = (value) => Buffer.from(JSON.stringify(value))
await files.mkdir('runs/vent', { recursive: true })
const directory = await files.mkdtemp('runs/vent/verify-')
console.log('Verification evidence in ' + directory)

async function recording(name, reason, count) {
  const run = join(directory, name)
  const brief = await json('examples/vent/' + name + '.json')
  const trace = await record(run, brief)
  const { receipt, assets } = await verify(run)
  const launch = await json(join(run, 'launch.json'))
  assert.equal(receipt.version, 1)
  assert.equal(receipt.runId, trace.run.run_id)
  assert.equal(receipt.programDigest, launch.programDigest)
  assert.deepEqual(receipt.brief, brief)
  assert.equal(receipt.source, await readFile(source, 'utf8'))
  assert.deepEqual(receipt.tools, launch.tools)
  assert.deepEqual(receipt.hashes, {
    brief: sha256(JSON.stringify(brief)), source: launch.sourceSha, manifest: launch.manifestSha,
    recipe: launch.job.recipe_sha,
  })
  assert.equal(receipt.reason, reason)
  assert.equal(receipt.decision, trace.run.workflow_outputs.decision)
  const expected = trace.run.workflow_outputs.released_sha || null
  assert.equal(receipt.releasedSha, expected)
  const hashes = [receipt.stock.sha]
  if (receipt.revision) hashes.push(receipt.revision.sha)
  assert.deepEqual(Object.keys(assets), hashes)
  for (const [digest, glb] of Object.entries(assets)) assert.equal(sha256(Buffer.from(glb, 'base64')), digest)
  assert.equal(receipt.steps.length, count)
  for (const [index, step] of receipt.steps.entries()) await verifyStep(step, trace, index)
  assert.ok(!JSON.stringify(receipt).includes(process.cwd()))
  assert.doesNotMatch(JSON.stringify(receipt), /runs\/vent|bundle\.json|result\.json|attempt-[\w-]+|output_preview/)
  return { run, trace, receipt }
}

function expectedInputs(input) {
  const fit = input.plan?.fit_sha ?? input.asset?.fit_sha ??
    input.checks?.find(({ role }) => role === 'fit')?.measurement.sha
  const route = input.plan?.evidence.sha ?? input.asset?.route_sha
  return { brief: input.job.brief_sha, stock: input.stock?.glb.sha ?? null,
    glb: input.asset?.glb.sha ?? null, fit: fit || null, route: route || null }
}

async function verifyStep(step, trace, index) {
  const row = trace.steps[index]
  const [, line, column] = row.call.source.match(/:(\d+):(\d+)$/)
  const first = Math.min(...trace.steps.map(({ started_at }) => Date.parse(started_at)))
  const input = await json(join(trace.run.run_root, dirname(row.result_path), 'inputs.json'))
  const phase = row.call.workspace?.split('/').at(-2) ??
    { export_stock: 'stock', export_revision: 'revision', repair: 'repair' }[row.call.command]
  assert.deepEqual(step, {
    boundary: row.call.command, phase, role: input.role ?? null, line: Number(line), column: Number(column),
    attempt: row.attempt, resultDigest: row.result_digest,
    artifactDigest: (row.value.glb ?? row.value.measurement ?? row.value.evidence).sha,
    inputDigests: expectedInputs(input),
    passed: row.value.passed ?? null, reason: row.value.reason ?? null,
    startMs: Date.parse(row.started_at) - first, endMs: Date.parse(row.completed_at) - first,
  })
}

async function withReport(run, transform, check) {
  transformReport = (trace) => {
    transform(trace)
    return trace
  }
  try {
    await check(verify(run))
  } finally {
    transformReport = (trace) => trace
  }
}

function rejectReport(run, transform, pattern) {
  return withReport(run, transform, (verification) => assert.rejects(verification, pattern))
}

async function withBytes(path, changed, check) {
  substitutions.set(resolve(path), changed)
  try {
    await check()
  } finally {
    substitutions.clear()
  }
}

function rejectBytes(run, path, changed, pattern) {
  return withBytes(path, changed, () => assert.rejects(verify(run), pattern))
}

const clear = await recording('clear', 'stock-pass', 3)
const clearDocument = join(clear.trace.run.run_root, dirname(clear.trace.steps[0].result_path), 'inputs.json')
const originalDocument = await readFile(clearDocument)
const whitespace = Buffer.concat([originalDocument, Buffer.from('\n ')])
await withBytes(clearDocument, whitespace, async () => {
  await assert.rejects(verify(clear.run), /Changed command input digest/)
  await assert.rejects(resume(clear.run), /Changed command input digest/)
})
const duplicateKey = Buffer.from(originalDocument.toString().replace('"job":', '"job":null,"job":'))
await rejectBytes(clear.run, clearDocument, duplicateKey, /Changed command input digest/)
await rejectReport(clear.run, ({ steps }) => {
  steps[0].call.source = steps[0].call.source.replace('/vent.orc:', '/missing/../vent.orc:')
}, /Wrong command source file/)
const clearMemo = join(clear.trace.run.run_root, 'memo.jsonl')
const checkedPrefix = (await readFile(clearMemo)).subarray(0, clear.trace.run.memo_offset)
await withBytes(clearMemo, Buffer.concat([checkedPrefix, Buffer.from('{unfinished')]), async () => {
  const { receipt } = await verify(clear.run)
  assert.equal(receipt.releasedSha, clear.receipt.releasedSha)
})

const narrow = await recording('narrow', 'route-exhausted', 4)
const twin = await recording('twin', 'revision-pass', 7)
assert.equal(clear.receipt.route, null)
assert.equal(clear.receipt.revision, null)
assert.equal(narrow.receipt.releasedSha, null)
assert.equal(narrow.receipt.route.found, false)
assert.equal(narrow.receipt.revision, null)
assert.equal(twin.receipt.route.found, true)
assert.equal(twin.receipt.releasedSha, twin.receipt.revision.sha)
assert.ok(twin.receipt.steps[1].endMs > twin.receipt.steps[2].startMs)

const { run, trace } = twin
const { stock, checks, plans } = trace.run.workflow_outputs
const fitPath = checks[0].measurement.path
const repairPath = plans[0].evidence.path
const resultPath = join(trace.run.run_root, trace.steps[0].result_path)
const headerPath = join(trace.run.run_root, 'run.json')
const header = await json(headerPath)
const node = (pin) => bytes({ ...header, interpreters: { node: { ...header.interpreters.node, ...pin } } })
for (const path of [source, manifest, 'src/vent/fit.js', repairPath, stock.glb.path, fitPath,
  join(dirname(fitPath), 'bundle.json'), resultPath]) {
  const original = await readFile(path)
  await rejectBytes(run, path, Buffer.concat([original, Buffer.from('\n ')]))
}
await rejectBytes(run, headerPath, node({ path: resolve(source) }))
await rejectBytes(run, headerPath, node({ digest: 'sha256:' + '0'.repeat(64) }))
await rejectBytes(run, headerPath, bytes({ ...header, program_digest: 'sha256:' + '0'.repeat(64) }))
const document = join(dirname(resultPath), 'inputs.json')
const { job: currentJob } = await json(document)
const { brief, brief_sha } = clear.trace.run.bound_inputs.job
await withBytes(document, bytes({ job: { ...currentJob, brief, brief_sha } }), async () => {
  await assert.rejects(verify(run), /Changed command input digest/)
  await assert.rejects(resume(run), /Changed command input digest/)
})
const otherFit = clear.trace.run.workflow_outputs.checks[0].measurement
await rejectBytes(run, fitPath, await readFile(otherFit.path), /Artifact digest mismatch/)

for (const transform of [
  ({ run }) => { run.programs = [] },
  ({ run }) => { run.run_id = 'wrong-run' },
  ({ run }) => { run.run_root += '-elsewhere' },
  ({ run }) => { run.status = 'failed' },
  ({ run }) => { run.bound_inputs.job.brief_sha = 'different' },
  ({ run }) => { run.workflow_checksum = 'sha256:' + '0'.repeat(64) },
  ({ run }) => { run.workflow_outputs.decision = 'hold' },
  ({ run }) => { run.workflow_outputs.reason = 'unresolved-clearance' },
  ({ run }) => { run.workflow_outputs.released_sha = stock.glb.sha },
  ({ steps }) => { steps[1].call.workspace = steps[2].call.workspace },
  ({ steps }) => { steps[1].call.source = resolve(source) + ':24:7' },
  ({ steps }) => { steps[1].call.source = resolve(source) + ':23:8' },
  ({ steps }) => { steps[1].call.source = resolve(manifest) + ':23:7' },
  ({ steps }) => { steps[1].identity = steps[2].identity },
  ({ steps }) => { steps[1].identity = steps[1].identity.replace('role[0]', 'role[1]') + '-different' },
  ({ steps }) => { steps[1].attempt += 1 },
  ({ steps }) => { steps.push({ ...steps[0], identity: 'unexpected' }) },
  ({ steps }) => { steps.pop() },
]) await rejectReport(run, transform)

await withReport(clear.run, ({ steps }) => { delete steps[1].completed_at }, async (verification) => {
  const { receipt } = await verification
  assert.equal(receipt.steps[1].startMs, null)
  assert.equal(receipt.steps[1].endMs, null)
  assert.ok(receipt.steps[2].endMs > 0)
})

const link = join(directory, 'link')
await files.symlink(resolve(run), link)
await assert.rejects(verify(link), /no links/)

const { run: clearRun, trace: clearTrace } = clear
const clearFit = clearTrace.steps[1]
const falseMeasurement = await json(clearFit.value.measurement.path)
falseMeasurement.metrics.studs[0].lower += 1
const changed = bytes(falseMeasurement)
const falseValue = { ...clearFit.value, measurement: { path: clearFit.value.measurement.path, sha: sha256(changed) } }
const falseBundle = bytes(falseValue)
const falseDigest = 'sha256:' + sha256(falseBundle)
const falseMemo = Buffer.from(checkedPrefix.toString().split('\n').map((line) => {
  if (!line) return line
  const entry = JSON.parse(line)
  if (entry.record === 'committed' && entry.result_path === clearFit.result_path) {
    return JSON.stringify({ ...entry, result_digest: falseDigest, value: falseValue })
  }
  if (entry.record === 'terminal') {
    entry.value.checks[0] = falseValue
    return JSON.stringify(entry)
  }
  return line
}).join('\n'))
substitutions.set(resolve(falseValue.measurement.path), changed)
substitutions.set(resolve(dirname(falseValue.measurement.path), 'bundle.json'), falseBundle)
substitutions.set(resolve(clearTrace.run.run_root, clearFit.result_path), falseBundle)
substitutions.set(resolve(clearMemo), falseMemo)
try {
  await rejectReport(clearRun, ({ run, steps }) => {
    run.memo_offset = falseMemo.length
    steps[1].value = falseValue
    steps[1].result_digest = falseDigest
    run.workflow_outputs.checks[0] = falseValue
  }, /Remeasured stock Fit/)
} finally {
  substitutions.clear()
}
console.log('Verified genuine release and hold receipts and rejected substituted evidence')
