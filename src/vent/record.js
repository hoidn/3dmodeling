import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import {
  checkDirectory, checkedDirectory, manifest, prepare, readArtifact, readPrivate, recipe, root, sha256, source,
} from './artifacts.js'
import { validateBrief } from './brief.js'

const exec = promisify(execFile)
const { ORCHESTRATOR_CLI: cli, ORCHESTRATOR_PYTHON: python } = process.env
const prefix = python && !cli ? ['-m', 'orchestrator'] : []
const entry = [source, '--entry-workflow', 'vent::build', '--source-root', dirname(source),
  '--command-boundaries-file', manifest]
const flags = ['--no-chat', '--max-retries', '0']
const json = async (path) => JSON.parse(await readPrivate(path))
const save = (path, value) => writeFile(path, JSON.stringify(value), { flag: 'wx', mode: 0o600 })

function orc(...args) {
  assert.equal(process.cwd(), root, 'Run the vent workshop from the checkout root')
  return exec(cli ?? (python || 'orchestrator'), [...prefix, ...args], {
    env: { ...process.env, PATH: dirname(process.execPath) + ':' + process.env.PATH },
    timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  })
}

async function launchFor(directory, value, runId) {
  checkDirectory(directory)
  const brief = validateBrief(value)
  const inputs = await recipe()
  const job = { brief, brief_sha: sha256(JSON.stringify(brief)), recipe_sha: sha256(JSON.stringify(inputs)),
    directory, script: join(root, 'workflows/vent/tool.mjs') }
  const { program_digest: programDigest } = JSON.parse((await orc('compile', ...entry)).stdout)
  assert.match(programDigest, /^sha256:[a-f0-9]{64}$/)
  return { root, job, programDigest, ...inputs, runId }
}

async function runIdAt(directory) {
  const state = await checkedDirectory(join(directory, 'state'))
  const entries = await readdir(state, { withFileTypes: true })
  assert.ok(entries.every((entry) => !entry.isSymbolicLink()), 'Unexpected link in state directory')
  const ids = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  assert.ok(ids.length <= 1, 'Ambiguous run directory')
  if (ids.length) assert.match(ids[0], /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/)
  return ids[0]
}

async function readReport(directory, runId) {
  assert.ok(runId, 'No bound vent run')
  assert.equal(await runIdAt(directory), runId, 'Unexpected run ID')
  const state = join(directory, 'state')
  const result = await orc('report', '--runs-root', state, '--run-id', runId, '--format', 'json')
  const trace = JSON.parse(result.stdout)
  assert.equal(trace.run.run_id, runId)
  assert.equal(resolve(trace.run.run_root), resolve(state, runId))
  return trace
}

async function readLaunch(directory) {
  checkDirectory(directory)
  return json(join(directory, 'launch.json'))
}

export async function report(directory) {
  return readReport(directory, (await readLaunch(directory)).runId)
}

export async function checkedLaunch(directory, trace) {
  return validateLaunch(directory, trace, await readLaunch(directory))
}

async function validateLaunch(directory, trace, launch) {
  const inputs = await json(join(directory, 'inputs.json'))
  assert.deepEqual(inputs, { job: launch.job }, 'Changed launch inputs')
  const { run } = trace
  assert.equal(run.run_id, launch.runId)
  const expected = await launchFor(directory, launch.job.brief, run.run_id)
  assert.equal(launch.sourceSha, expected.sourceSha, 'Changed vent launch source')
  assert.equal(launch.manifestSha, expected.manifestSha, 'Changed vent launch manifest')
  assert.deepEqual(launch.tools, expected.tools, 'Changed vent launch command closure')
  assert.deepEqual(launch, expected, 'Changed vent launch')
  assert.equal(resolve(run.run_root), resolve(directory, 'state', launch.runId))
  assert.equal(run.workflow_file, source)
  assert.deepEqual(run.bound_inputs, inputs)
  assert.equal(run.workflow_checksum, 'sha256:' + launch.sourceSha)
  assert.ok(!Object.hasOwn(run, 'programs'), 'Rebased vent run')
  await checkHeader(directory, launch, run, inputs)
  return launch
}

async function checkHeader(directory, launch, run, inputs) {
  const header = await json(join(directory, 'state', launch.runId, 'run.json'))
  assert.equal(header.run_id, launch.runId)
  assert.equal(resolve(header.result_root), resolve(run.run_root))
  assert.deepEqual(header.bound_inputs, inputs)
  assert.equal(header.workflow_checksum, run.workflow_checksum)
  assert.equal(header.program_digest, launch.programDigest)
  assert.equal(header.workflow_file, source)
  assert.deepEqual(header.resume_request, {
    command_boundaries_path: manifest, entry_workflow: 'vent::build', imported_workflow_bundles_path: null,
    input_file: join(directory, 'inputs.json'), input_overrides: {}, prompt_externs_path: null,
    provider_externs_path: null, source_roots: [dirname(source)],
  }, 'Changed resume request')
  assert.deepEqual(Object.keys(header.interpreters), ['node'])
  const { path, digest } = header.interpreters.node
  assert.ok(isAbsolute(path))
  assert.equal(await realpath(path), launch.node.path)
  assert.equal(digest, 'sha256:' + launch.node.digest)
}

async function bindRun(directory, launch) {
  const file = join(directory, 'launch.json')
  const temporary = file + '.' + randomUUID()
  await save(temporary, launch)
  assert.equal(JSON.stringify(await readLaunch(directory)), JSON.stringify({ ...launch, runId: null }),
    'Launch already bound or changed')
  await rename(temporary, file)
}

function completed(trace) {
  assert.equal(trace.run.status, 'completed')
  const outcome = trace.run.workflow_outputs
  assert.ok(['release', 'hold'].includes(outcome.decision), 'Invalid vent outcome: ' + outcome.reason)
  return trace
}

export async function record(directory, brief) {
  const launch = await launchFor(directory, brief, null)
  await prepare(directory)
  assert.equal(await runIdAt(directory), undefined, 'Run already exists')
  const input = join(directory, 'inputs.json')
  const file = join(directory, 'launch.json')
  await save(input, { job: launch.job })
  await save(file, launch)
  const run = orc('run', ...entry, '--input-file', input, '--state-dir', join(directory, 'state'), ...flags)
  const finished = run.then(() => true, () => true)
  // Pin the ID during the run, including when a later effect fails.
  while (!launch.runId) {
    const done = await Promise.race([finished, delay(100)])
    launch.runId = await runIdAt(directory)
    if (done) break
  }
  if (launch.runId) await bindRun(directory, launch)
  await run
  return completedReport(directory)
}

async function completedReport(directory) {
  const trace = completed(await report(directory))
  await checkedLaunch(directory, trace)
  return trace
}

export async function readCommits(directory, trace) {
  const { run_id, memo_offset } = trace.run
  const memo = await readPrivate(join(directory, 'state', run_id, 'memo.jsonl'))
  assert.ok(Number.isSafeInteger(memo_offset) && memo_offset >= 0 && memo_offset <= memo.length,
    'Invalid report memo offset')
  const prefix = memo.subarray(0, memo_offset)
  assert.ok(!prefix.length || prefix.at(-1) === 10, 'Incomplete report memo prefix')
  const commits = new Map()
  for (const line of prefix.toString('utf8').split('\n').slice(0, -1)) {
    const entry = JSON.parse(line)
    if (entry.record !== 'committed') continue
    assert.ok(!commits.has(entry.result_path), 'Duplicate command commit')
    commits.set(entry.result_path, entry)
  }
  return commits
}

export async function checkCommitted(directory, runId, step, commits) {
  const { value, call, identity, attempt } = step
  assert.equal(step.status, 'completed')
  assert.ok(Number.isSafeInteger(attempt) && attempt > 0, 'Invalid command attempt')
  const folder = join('effects', sha256(identity), 'attempt-' + attempt)
  const result = join(folder, 'result.json')
  assert.equal(step.result_path, result, 'Unexpected runtime result path')
  const commit = commits.get(result)
  assert.ok(commit, 'Missing command commit')
  assert.equal(commit.identity, identity, 'Wrong committed identity')
  assert.equal(commit.attempt, attempt, 'Wrong committed attempt')
  assert.equal(commit.result_digest, step.result_digest, 'Wrong committed result digest')
  const attemptDirectory = join(directory, 'state', runId, folder)
  const document = await readPrivate(join(attemptDirectory, 'inputs.json'))
  assert.equal('sha256:' + sha256(document), commit.input_parts.document, 'Changed command input digest')
  const bytes = await readPrivate(join(attemptDirectory, 'result.json'))
  assert.equal('sha256:' + sha256(bytes), step.result_digest, 'Changed runtime result digest')
  const slot = {
    export_stock: 'stock', export_revision: 'revision', repair: 'repair',
    inspect: (value.route_sha ? 'revision/' : 'stock/') + value.role,
  }[call.command]
  const ref = value.glb ?? value.measurement ?? value.evidence
  assert.deepEqual(ref, { path: ref.path, sha: ref.sha }, 'Invalid artifact reference')
  const artifact = await readArtifact(directory, slot, ref)
  const bundle = await readPrivate(join(dirname(ref.path), 'bundle.json'))
  assert.deepEqual(bundle, bytes, 'Changed private command bundle')
  assert.deepEqual(JSON.parse(bundle), value)
  return { input: JSON.parse(document), artifact, artifactDigest: ref.sha }
}

export async function resume(directory) {
  const launch = await readLaunch(directory)
  const unbound = launch.runId === null
  if (unbound) launch.runId = await runIdAt(directory)
  const { runId } = launch
  const trace = await readReport(directory, runId)
  await validateLaunch(directory, trace, launch)
  const completedSteps = trace.steps.filter(({ status }) => status === 'completed')
  if (completedSteps.length) {
    const commits = await readCommits(directory, trace)
    for (const step of completedSteps) {
      const { input } = await checkCommitted(directory, runId, step, commits)
      assert.deepEqual(input.job, launch.job, 'Changed command job')
    }
  }
  if (unbound) await bindRun(directory, launch)
  if (trace.run.status === 'completed') return completed(trace)
  await orc('resume', runId, '--state-dir', join(directory, 'state'), ...flags)
  return completedReport(directory)
}
