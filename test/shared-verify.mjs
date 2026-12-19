import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import files from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const { readFile, rm, writeFile } = files
const execFile = childProcess.execFile
const exec = promisify(execFile)
const substitutions = new Map()
let projectReport = (trace) => trace

// Project faults into the verifier's reads while the CLI checks the original run.
files.readFile = async (path, ...options) => substitutions.has(path)
  ? substitutions.get(path) : readFile(path, ...options)
childProcess.execFile = Object.assign((...args) => execFile(...args), {
  [promisify.custom]: async (...args) => {
    const result = await exec(...args)
    if (!args[1].includes('report')) return result
    return { ...result, stdout: JSON.stringify(projectReport(JSON.parse(result.stdout))) }
  },
})
syncBuiltinESMExports()

const { verifyShared } = await import('../src/shared/verify.js')
const { checkRequest, readMemo, resume, start } = await import('../src/shared/record.js')
const { fixture } = await import('./shared-cli.mjs')
const { controlPoints } = await import('./shared-controls.mjs')
const { manifest, source } = await import('../src/shared/workspace.js')
const { sha256 } = await import('../src/vent/artifacts.js')

const proposal = (key) => ({ points: controlPoints[key].map(([s, h]) => ({ s, h })) })
const operator = 'private-operator-sentinel'

async function record(sequence, action) {
  const workspace = await fixture(sequence)
  const { root, state } = workspace
  try {
    if (action === 'EXPIRED') {
      const path = join(root, source)
      await writeFile(path, (await readFile(path, 'utf8')).replace(':timeout-sec 3600', ':timeout-sec 5'))
      workspace.expiryFixture = true
    }
    const before = await start(workspace)
    if (!action) return { workspace, trace: before }
    const request = await checkRequest(root, before)
    if (action === 'EXPIRED') await delay(Math.max(0, request.deadline * 1000 - Date.now() + 100))
    else {
      const cancel = action === 'CANCELLED'
      const result = await workspace.cli(['input', cancel ? 'cancel' : 'answer',
        before.run.run_id, request.request_id, '--by', operator, '--state-dir', state,
        ...(cancel ? [] : ['--value', JSON.stringify(action)])])
      assert.equal(result.code, 0, result.stderr)
    }
    return { workspace, trace: await resume(root), request }
  } catch (error) {
    await cleanup(workspace)
    throw error
  }
}

async function cleanup({ root, env }) {
  await Promise.all([root, env.HOME].map((path) => rm(path, { recursive: true, force: true })))
}

async function check(sequence, action, reason, roundNames, additional = async () => {}) {
  const recording = await record(sequence, action)
  const { workspace, trace, request } = recording
  try {
    const { receipt, assets } = await verifyShared(workspace.root)
    assert.equal(receipt.mode, 'stand-in')
    assert.equal(receipt.runId, trace.run.run_id)
    assert.equal(receipt.reason, reason)
    assert.equal(receipt.releasedSha, trace.run.workflow_outputs.released_sha || null)
    assert.deepEqual(receipt.rounds.map(({ round }) => round), roundNames)
    assert.equal(receipt.usage.synthetic, true)
    assert.equal(receipt.usage.attempts, sequence.length)
    if (sequence.some(({ __fault }) => __fault === 'unknown-usage')) {
      assert.equal(receipt.usage.unknownAttempts, 1)
      assert.equal(receipt.usage.missingAttempts, 0)
      assert.equal(receipt.usage.partial, true)
      assert.equal(receipt.usage.costUsd, null)
      assert.equal(receipt.usage.dispatchCostUsd, null)
      assert.equal(receipt.usage.tokens, null)
      assert.deepEqual(receipt.retained.map(({ before, after }) => [before.costUsd, after.costUsd]), [[null, null]])
    } else {
      assert.ok(Math.abs(receipt.usage.costUsd - 0.0000332 * sequence.length) < 1e-12)
      assert.ok(Math.abs(receipt.usage.dispatchCostUsd - 0.0000539 * sequence.length) < 1e-12)
    }
    assert.equal(receipt.retained.length, request ? sequence.length : 0)
    assert.equal(receipt.steps.filter(({ kind }) => kind === 'attest').length, roundNames.length)
    assert.equal(receipt.steps.length, trace.steps.length)
    assert.ok(receipt.steps.every(({ inputDigest, startMs, endMs }) =>
      /^sha256:[a-f0-9]{64}$/.test(inputDigest) && startMs >= 0 && endMs >= startMs))
    for (const [sha, bytes] of Object.entries(assets)) assert.equal(sha256(Buffer.from(bytes, 'base64')), sha)
    for (const { east, west, motion } of receipt.rounds) assert.ok(east.metrics && west.metrics && motion.metrics)
    const serialized = JSON.stringify(receipt)
    for (const sentinel of [workspace.root, workspace.env.HOME, operator, 'result.json', 'offline-operator',
      'prompt.txt', 'turn.completed.usage', 'output_preview']) assert.ok(!serialized.includes(sentinel))
    if (request) {
      assert.deepEqual(receipt.request.shownHashes, request.show.map(({ sha256 }) => sha256))
      assert.equal(receipt.request.requestDigest, request.request_id)
      assert.equal(receipt.request.questionDigest, request.question_digest)
      assert.equal(receipt.request.value, ['HOLD', 'RELEASE'].includes(action) ? action : null)
      assert.ok(!serialized.includes(JSON.stringify(request.question)))
    } else {
      assert.equal(receipt.request, null)
    }
    await additional({ ...recording, receipt, assets })
    console.log('ok', reason)
  } finally {
    await cleanup(workspace)
  }
}

async function withProjection(root, path, contents, message) {
  substitutions.set(path, contents)
  try {
    await assert.rejects(verifyShared(root), message ?? assert.AssertionError)
  } finally {
    substitutions.clear()
  }
}

async function projectedReport(root, transform) {
  projectReport = (report) => {
    transform(report)
    return report
  }
  try {
    await assert.rejects(verifyShared(root), assert.AssertionError)
  } finally {
    projectReport = (trace) => trace
  }
}

const encode = (value) => Buffer.from(JSON.stringify(value))
async function corrupt({ workspace: { root }, trace, request }) {
  const run = trace.run.run_root
  const designer = trace.steps.find((step) => step.kind === 'provider')
  const fits = trace.steps.filter((step) => step.call.command === 'inspect')
  const meter = join(run, dirname(designer.result_path), 'usage.json')
  const prompt = join(run, dirname(designer.result_path), 'prompt.txt')
  const originalUsage = JSON.parse(await readFile(meter))
  const faults = [
    [join(root, manifest), Buffer.concat([await readFile(join(root, manifest)), Buffer.from(' ')])],
    [join(run, designer.result_path), await readFile(join(run, fits[0].result_path))],
    [join(root, fits[0].value.measurement.path), await readFile(join(root, fits[1].value.measurement.path))],
    [join(root, 'request.json'), encode({ ...request, request_id: 'sha256:' + '0'.repeat(64) })],
    [meter, encode(originalUsage)],
    [meter, encode({ ...originalUsage, rows: [] })],
    [prompt, Buffer.from('private-prompt-sentinel')],
    ...request.show.map(({ path }) => [join(root, path), Buffer.from('changed after answer')]),
  ]
  for (const [path, bytes] of faults) await withProjection(root, path, bytes)
  const memo = join(run, 'memo.jsonl')
  const rows = await readMemo(root, trace)
  await withProjection(root, memo, Buffer.from(rows.map((row) =>
    JSON.stringify(row.identity === designer.identity ? { ...row, attempt: 2 } : row)).join('\n') + '\n'))
  await projectedReport(root, ({ steps }) => {
    steps.find((step) => step.kind === 'provider').call.source = designer.call.source.replace(/:\d+:\d+$/, ':1:1')
  })
  await projectedReport(root, ({ steps }) => {
    steps.push(steps.find((step) => step.call.workspace?.endsWith('/east')))
  })
  await projectedReport(root, ({ steps }) => {
    const first = steps.find((step) => step.call.workspace === 'artifacts/first/east')
    first.value.glb_sha = fits[0].value.glb_sha
  })
  console.log('ok substituted private authority, source, attempt, role, meter and shown evidence')
}

async function repeatedAsset({ workspace: { root }, receipt, trace }) {
  const [, first, revision] = receipt.rounds
  assert.equal(first.sha, revision.sha)
  const step = (round) => trace.steps.find(({ call }) => call.workspace === 'artifacts/' + round + '/east')
  const before = step('first').value.measurement.path
  const after = step('revision').value.measurement.path
  await withProjection(root, join(root, after), await readFile(join(root, before)))
}

await check([proposal('both')], 'RELEASE', 'approved', ['stock', 'first'], corrupt)
await check([proposal('east'), proposal('east')], null, 'revision-exhausted',
  ['stock', 'first', 'revision'], repeatedAsset)
await Promise.all([
  check([proposal('east'), proposal('both')], 'RELEASE', 'approved', ['stock', 'first', 'revision']),
  check([proposal('both')], 'HOLD', 'operator-hold', ['stock', 'first']),
  check([proposal('both')], 'CANCELLED', 'cancelled', ['stock', 'first']),
  check([proposal('both')], 'EXPIRED', 'expired', ['stock', 'first']),
  check([{ __fault: 'unknown-usage', proposal: proposal('both') }], 'HOLD', 'operator-hold', ['stock', 'first']),
  check([{ points: [{ s: 1, h: 53 }, { s: 2, h: -53 }] }], null, 'unformable-arm', ['stock'],
    async ({ receipt }) => assert.equal(receipt.steps.find(({ kind }) => kind === 'form').reason, 'unformable-arm')),
])
