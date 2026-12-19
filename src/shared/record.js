import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, constants, lstat, open, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { root as checkout, sha256 } from '../vent/artifacts.js'
import { makeJob, manifest, prepare, providers, recipe, roles, source } from './workspace.js'

const exec = promisify(execFile)
const version = '0.4.0'
const priceDigest = 'b49d1d5bb860b61455ea410b589ffe6a9497f4db8cee4170516b5d344e9af524'
const entry = [source, '--entry-workflow', 'shared::commission', '--source-root', dirname(source),
  '--provider-externs-file', providers, '--command-boundaries-file', manifest]
const flags = (cap) => ['--no-chat', '--max-retries', '0', '--max-cost-usd', cap]
const digest = (bytes) => 'sha256:' + sha256(bytes)
const save = (file, value) => writeFile(file, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 })
const pythonIsolation = '-I'
const validDigest = /^sha256:[a-f0-9]{64}$/
const sameAttempt = (a, b) => a.identity === b.identity && a.attempt === b.attempt
const one = (items, label) => {
  assert.equal(items.length, 1, 'Expected exactly one ' + label)
  return items[0]
}

async function privateRoot(root) {
  assert.ok(isAbsolute(root))
  assert.equal(await realpath(root), root, 'Recording root moved or linked')
  const stat = await lstat(root)
  assert.ok(stat.isDirectory() && (stat.mode & 0o077) === 0 && stat.uid === process.getuid(),
    'Expected a private recording directory')
}

export async function readRecording(root, path) {
  assert.ok(!isAbsolute(path))
  const parts = path.split('/')
  assert.ok(parts.every((part) => part && part !== '.' && part !== '..' && !part.includes('\\')),
    'Invalid recording path')
  const filename = parts.pop()
  let parent = root
  for (const part of parts) {
    parent = join(parent, part)
    assert.ok((await lstat(parent)).isDirectory(), 'Unexpected linked recording directory')
  }
  const file = join(parent, filename)
  assert.ok((await lstat(file)).isFile(), 'Expected a regular recording file')
  return readFile(file)
}

const json = async (root, path) => JSON.parse(await readRecording(root, path))

async function executable(name, path) {
  const candidates = name.includes('/') ? [resolve(name)] : path.split(delimiter).map((dir) => resolve(dir, name))
  for (const file of candidates) {
    try {
      await access(file, constants.X_OK)
      const real = await realpath(file)
      assert.ok((await lstat(real)).isFile(), 'Executable must be a file')
      return { file, real, sha: sha256(await readFile(real)) }
    } catch (error) {
      if (!['ENOENT', 'EACCES', 'ENOTDIR'].includes(error.code)) throw error
    }
  }
  throw new Error('Executable unavailable — ' + name)
}

function liveEnv() {
  const paths = process.env.PATH.split(delimiter).filter(isAbsolute)
  assert.ok(isAbsolute(process.env.HOME), 'Expected an absolute trusted host home')
  const env = { HOME: process.env.HOME, PATH: [dirname(process.execPath), ...paths].join(delimiter),
    LANG: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  if (process.env.CODEX_HOME) {
    assert.ok(isAbsolute(process.env.CODEX_HOME))
    env.CODEX_HOME = process.env.CODEX_HOME
  }
  return env
}

async function standInEnv(home) {
  await privateRoot(home)
  const path = join(home, 'bin')
  assert.ok((await lstat(path)).isDirectory())
  assert.deepEqual((await readdir(path)).sort(), ['codex', 'node'], 'Expected closed fixture PATH')
  assert.ok((await lstat(join(path, 'codex'))).isFile(), 'Expected local Codex stand-in')
  assert.equal(await realpath(join(path, 'node')), await realpath(process.execPath))
  const stub = await readRecording(home, 'bin/codex')
  assert.ok(stub.toString('utf8').startsWith('#!' + process.execPath + '\n'), 'Expected Node stand-in')
  return { HOME: home, PATH: path, LANG: 'C.UTF-8' }
}

async function invoke(file, args, root, env, timeout = 30000) {
  try {
    const { stdout, stderr } = await exec(file, args, { cwd: root, env, timeout, maxBuffer: 8 * 1024 * 1024 })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return { code: error.code ?? error.signal ?? 'unknown', stdout: error.stdout, stderr: error.stderr }
  }
}

function success(result, operation) {
  assert.equal(result.code, 0, operation + ' failed. See the private recording.')
  return result.stdout
}

const installationProbe = `
import importlib.metadata as m, json, orchestrator, sys
from importlib.resources import files
distribution = m.distribution('orchestrator')
metadata = json.loads(distribution.read_text('direct_url.json') or '{}')
print(json.dumps(dict(version=distribution.version,
    package=orchestrator.__file__, python=sys.executable,
    editable=metadata.get('dir_info', {}).get('editable', False),
    price=str(files('orchestrator.providers').joinpath('price_table.json')))))
`

async function pythonFor(command, prefix, path) {
  if (prefix.length) return command
  const file = await open(command.real, 'r')
  const buffer = Buffer.alloc(256)
  try {
    await file.read(buffer)
  } finally {
    await file.close()
  }
  const line = buffer.toString('utf8').split('\n', 1)[0]
  const direct = /^#!\s*(\/\S*\/python[0-9.]*)$/.exec(line)
  const viaEnv = /^#!\/usr\/bin\/env (python[0-9.]*)$/.exec(line)
  assert.ok(direct || viaEnv, 'Use an ORC Python console script or select ORCHESTRATOR_PYTHON')
  return executable((direct ?? viaEnv)[1], path)
}

async function readInstallation(interpreter, root, env) {
  const raw = await invoke(interpreter.file, [pythonIsolation, '-c', installationProbe], root, env)
  const installed = JSON.parse(success(raw, 'Read ORC installation'))
  assert.equal(installed.version, version, 'Unexpected ORC distribution')
  assert.equal(await realpath(installed.python), interpreter.real)
  const bytes = await readFile(installed.price)
  const sha = sha256(bytes)
  assert.equal(sha, priceDigest, 'Unexpected ORC price table')
  const { source: vendors, date } = JSON.parse(bytes)
  const revision = installed.editable
    ? await invoke('/usr/bin/git', ['-C', dirname(installed.package), 'rev-parse', 'HEAD'], root, env)
    : null
  const identity = revision?.code === 0 ? revision.stdout.trim() : sha
  return { interpreter, version, package: installed.package,
    price: { path: installed.price, source: vendors, date, revision: identity, sha } }
}

export async function selectOrc(settings) {
  const { ORCHESTRATOR_CLI: cli, ORCHESTRATOR_PYTHON: python, PATH: path } = settings
  const command = await executable(cli || python || 'orchestrator', path)
  const prefix = !cli && python ? ['-m', 'orchestrator'] : []
  const interpreter = await pythonFor(command, prefix, path)
  return { file: command.file, prefix, pythonFile: interpreter.file }
}

export function orcInvocation({ file, prefix, pythonFile }) {
  assert.ok(isAbsolute(file) && isAbsolute(pythonFile), 'Resolve ORC and Python before closing PATH')
  assert.deepEqual(prefix, prefix.length ? ['-m', 'orchestrator'] : [])
  return [pythonFile, pythonIsolation, ...(prefix.length ? prefix : [file])]
}

async function toolsFor(root, env, selection) {
  const invocation = orcInvocation(selection)
  const command = await executable(selection.file, env.PATH)
  const interpreter = await executable(selection.pythonFile, env.PATH)
  const installation = await readInstallation(interpreter, root, env)
  const codex = await executable('codex', env.PATH)
  return { orc: { command, prefix: selection.prefix, invocation, ...installation }, codex }
}

function orc(root, env, tools, args, timeout) {
  const [file, ...prefix] = tools.orc.invocation
  return invoke(file, [...prefix, ...args], root, env, timeout)
}

async function staged(root) {
  const read = (path) => readRecording(root, path)
  const pins = await recipe(read)
  const sourceSha = sha256(await read(source))
  const providersSha = sha256(await read(providers))
  const { shared_closure } = JSON.parse(await read(manifest))
  const directories = shared_closure.filter((path) => path.startsWith('node_modules/'))
  for (const path of directories) {
    const files = await readdir(join(root, path), { recursive: true, withFileTypes: true })
    assert.ok(files.every((file) => file.isFile() || file.isDirectory()), 'Unexpected closure entry')
    const actual = files.filter((file) => file.isFile()).map((file) => relative(root, join(file.parentPath, file.name))).sort()
    assert.deepEqual(actual, Object.keys(pins.files).filter((file) => file.startsWith(path + '/')).sort(),
      'Changed dependency directory contents')
  }
  return { ...pins, sourceSha, providersSha }
}

function requestForms(value) {
  if (!value || typeof value !== 'object') return []
  if (value.class === 'request_input' && value.k === 'perform') return [value]
  return Object.values(value).flatMap(requestForms)
}

async function authoredRequest(root, launch) {
  const code = (await readRecording(root, source)).toString('utf8')
  const pattern = /\(request-input \(release[^\n]+\n\s*:timeout-sec (\d+) :show \(glb\.path east west motion\)\)/g
  const [, timeout] = one([...code.matchAll(pattern)], 'literal release request')
  const seconds = Number(timeout)
  assert.equal(seconds, launch.expiryFixture ? 5 : 3600, 'Unexpected authored release timeout')
  const bytes = await readRecording(root, launch.compiled.path)
  assert.equal(sha256(bytes), launch.compiled.sha, 'Changed compiled program bytes')
  const request = one(requestForms(JSON.parse(bytes).definitions), 'compiled release request')
  assert.equal(request.timeout_sec.k, 'lit')
  assert.equal(request.timeout_sec.v, seconds, 'Compiled timeout differs from release source')
  return request
}

async function compile(root, env, tools) {
  const result = await orc(root, env, tools, ['compile', ...entry])
  if (result.code !== 0) await save(join(root, 'compile-failure.json'), result)
  const { program_digest: programDigest, artifact_paths } = JSON.parse(success(result, 'Compile'))
  assert.match(programDigest, validDigest)
  const path = relative(root, artifact_paths.closed_program)
  return { programDigest, compiled: { path, sha: sha256(await readRecording(root, path)) } }
}

async function runIdAt(root) {
  const state = join(root, 'state')
  assert.ok((await lstat(state)).isDirectory())
  const entries = await readdir(state, { withFileTypes: true })
  assert.ok(entries.every((entry) => !entry.isSymbolicLink()), 'Unexpected link in state root')
  const ids = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  assert.ok(ids.length <= 1, 'Ambiguous shared run ID')
  if (ids.length) assert.match(ids[0], /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/)
  return ids[0]
}

async function bindRun(root, launch, runId) {
  const file = join(root, 'launch.json')
  const temporary = file + '.' + randomUUID()
  const bound = { ...launch, runId }
  await save(temporary, bound)
  assert.deepEqual(await json(root, 'launch.json'), launch, 'Shared launch already bound or changed')
  await rename(temporary, file)
}

async function launchContext(root) {
  await privateRoot(root)
  const launch = await json(root, 'launch.json')
  assert.equal(launch.root, root)
  assert.ok(['stand-in', 'live'].includes(launch.mode))
  const live = launch.mode === 'live'
  const env = live ? liveEnv() : await standInEnv(launch.standInHome)
  const selection = live ? await selectOrc({ ...process.env, PATH: env.PATH }) : launch.selection
  const tools = await toolsFor(root, env, selection)
  assert.deepEqual(tools, launch.tools, 'Changed ORC, provider executable or price table')
  assert.deepEqual(await staged(root), launch.pins, 'Changed staged source, manifests, closure or Node')
  assert.deepEqual(await json(root, 'inputs.json'), { job: launch.job }, 'Changed normalized inputs')
  assert.deepEqual(launch.job, await makeJob(root, (path) => readRecording(root, path)), 'Changed shared job')
  assert.deepEqual(launch.flags, flags(launch.flags.at(-1) === '0' && !live ? '0' : '0.25'))
  assert.ok(launch.expiryFixture === false || (!live && launch.expiryFixture === true))
  const requestForm = await authoredRequest(root, launch)
  assert.equal(await runIdAt(root), launch.runId, 'Unexpected run in recording state')
  assert.ok(launch.runId, 'No bound shared run')
  return { launch, env, tools, requestForm }
}

async function readReport(root, context) {
  const { launch, env, tools } = context
  const { runId, job, pins, programDigest } = launch
  const state = join(root, 'state')
  const result = await orc(root, env, tools, ['report', '--runs-root', state, '--run-id', runId, '--format', 'json'])
  const trace = JSON.parse(success(result, 'Read checked ORC report'))
  const { run } = trace
  assert.equal(run.run_id, runId)
  assert.equal(run.run_root, join(state, runId))
  assert.equal(run.workflow_file, source)
  assert.equal(run.workflow_checksum, 'sha256:' + pins.sourceSha)
  assert.deepEqual(run.bound_inputs, { job })
  assert.ok(!Object.hasOwn(run, 'programs'), 'Rebased shared run')
  const header = await json(root, join('state', runId, 'run.json'))
  assert.equal(header.run_id, runId)
  assert.equal(resolve(root, header.result_root), run.run_root)
  assert.equal(header.workflow_file, source)
  assert.equal(header.workflow_checksum, run.workflow_checksum)
  assert.deepEqual(header.bound_inputs, run.bound_inputs)
  assert.equal(header.program_digest, programDigest)
  assert.deepEqual(header.resume_request, {
    command_boundaries_path: manifest, entry_workflow: 'shared::commission', imported_workflow_bundles_path: null,
    input_file: 'inputs.json', input_overrides: {}, prompt_externs_path: null,
    provider_externs_path: providers, source_roots: [dirname(source)],
  })
  assert.deepEqual(Object.keys(header.interpreters), ['node'])
  assert.equal(await realpath(header.interpreters.node.path), pins.node.path)
  assert.equal(header.interpreters.node.digest, 'sha256:' + pins.node.digest)
  return trace
}

export async function checkedReport(root) {
  const context = await launchContext(root)
  return { trace: await readReport(root, context), launch: context.launch }
}

export async function report(root) {
  return (await checkedReport(root)).trace
}

async function memoBytes(root, trace) {
  const { run_id, memo_offset } = trace.run
  assert.match(run_id, /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/)
  const bytes = await readRecording(root, join('state', run_id, 'memo.jsonl'))
  assert.ok(Number.isSafeInteger(memo_offset) && memo_offset > 0 && memo_offset <= bytes.length)
  const prefix = bytes.subarray(0, memo_offset)
  assert.equal(prefix.at(-1), 10, 'Incomplete checked memo prefix')
  return prefix
}

const memoRows = (prefix) => prefix.toString('utf8').trimEnd().split('\n').map(JSON.parse)

export async function readMemo(root, trace) {
  return memoRows(await memoBytes(root, trace))
}

function refsFor(step) {
  const value = step.value
  switch (step.call.command) {
    case 'stock': return [value.glb]
    case 'inspect': return [value.measurement]
    case 'form': return value.variant === 'BUILT' ? [value.asset.glb, value.stations] : []
    default: return []
  }
}

async function committed(root, trace, row) {
  const step = one(trace.steps.filter((step) => sameAttempt(step, row)), 'reported commit')
  assert.equal(step.status, 'completed')
  assert.equal(step.effect_class, row.effect_class)
  assert.equal(step.result_path, row.result_path)
  assert.equal(step.result_digest, row.result_digest)
  assert.deepEqual(step.value, row.value)
  if (row.effect_class !== 'request_input') {
    const path = join('state', trace.run.run_id, row.result_path)
    assert.equal(digest(await readRecording(root, path)), row.result_digest, 'Changed committed result bundle')
  }
  const artifacts = []
  const refs = refsFor(step)
  assert.deepEqual(step.call.files ?? [], refs.map(({ path }) => path))
  for (const { path, sha } of refs) {
    assert.match(path, /^artifacts\/(stock|first|revision)\/(?:(east|west|motion)\/)?attempt-[a-zA-Z0-9]{6}\/(vent\.glb|stations\.json|measurement\.json)$/)
    assert.equal(sha256(await readRecording(root, path)), sha, 'Changed committed artifact — ' + path)
    artifacts.push({ path, sha })
  }
  return { identity: row.identity, attempt: row.attempt, resultDigest: row.result_digest, artifacts }
}

async function providerAttempt(root, trace, row) {
  const file = join('state', trace.run.run_id, dirname(row.result_path), 'usage.json')
  let sha = null
  try {
    sha = sha256(await readRecording(root, file))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return { identity: row.identity, attempt: row.attempt, usagePath: file, sha }
}

export async function snapshot(root, trace) {
  const prefix = await memoBytes(root, trace)
  const rows = memoRows(prefix)
  assert.ok(rows.every((row) => !['invalidated', 'rebased'].includes(row.record)), 'Changed shared execution history')
  const commits = await Promise.all(rows.filter((row) => row.record === 'committed').map((row) =>
    committed(root, trace, row)))
  const providerIds = new Set(trace.steps.filter((step) => step.kind === 'provider').map((step) => step.identity))
  const attempts = await Promise.all(rows.filter((row) => row.record === 'started' && providerIds.has(row.identity))
    .map((row) => providerAttempt(root, trace, row)))
  const headerSha = sha256(await readRecording(root, join('state', trace.run.run_id, 'run.json')))
  return { report: trace, headerSha, memo: { length: prefix.length, sha: sha256(prefix) }, commits, attempts }
}

export async function checkRetained(root, before, trace) {
  const prefix = await memoBytes(root, trace)
  assert.ok(prefix.length >= before.memo.length, 'Truncated retained memo')
  assert.equal(sha256(prefix.subarray(0, before.memo.length)), before.memo.sha, 'Changed retained memo')
  assert.equal(before.report.run.run_id, trace.run.run_id, 'Changed retained run ID')
  assert.equal(before.report.run.memo_offset, before.memo.length, 'Changed retained memo offset')
  const after = await snapshot(root, trace)
  assert.equal(after.headerSha, before.headerSha, 'Changed retained run header')
  assert.deepEqual(after.commits.slice(0, before.commits.length), before.commits, 'Changed retained commits or artifacts')
  assert.deepEqual(after.attempts, before.attempts, 'Changed provider attempts or usage')
  return after
}

function requestPayload(request) {
  const { identity, attempt, result_path, deadline_elapsed, ...payload } = request
  assert.ok(identity && Number.isSafeInteger(attempt) && result_path && typeof deadline_elapsed === 'boolean')
  return payload
}

function requestRefs(trace, request) {
  const assetStep = trace.steps.findLast((step) =>
    step.call.command === 'stock' || (step.call.command === 'form' && step.value?.variant === 'BUILT'))
  const asset = assetStep.value.asset ?? assetStep.value
  const checks = roles.map((role) => one(trace.steps.filter((step) =>
    step.call.command === 'inspect' && step.call.workspace === join('artifacts', asset.round, role)), role + ' inspection'))
  const refs = [asset.glb, ...checks.map((step, index) => {
    assert.equal(step.status, 'completed')
    assert.equal(step.value.role, roles[index])
    assert.equal(step.value.glb_sha, asset.glb.sha)
    assert.equal(step.value.summary.passed, true)
    assert.ok(request.depends_on.includes(step.identity), 'Release lacks an inspection dependency')
    return step.value.measurement
  })]
  const summaries = request.question.split('\n').filter((line) => line.startsWith('[')).map(JSON.parse)
  assert.deepEqual(summaries, [checks.map((step) => step.value.summary)], 'Question differs from joined summaries')
  assert.ok(request.question.includes(asset.glb.sha), 'Question does not identify the candidate')
  return refs
}

async function checkFrozenRequest(root, trace, request, requestForm) {
  const { identity, attempt, result_path, request_id, question, question_digest } = request
  const rows = await readMemo(root, trace)
  const start = one(rows.filter((row) => row.record === 'started' && row.host_request), 'request start')
  const suspension = one(rows.filter((row) => row.record === 'suspended'), 'host suspension')
  const step = one(trace.steps.filter((step) => step.kind === 'request_input'), 'reported request')
  assert.deepEqual(start.host_request, requestPayload(request), 'Changed frozen request payload')
  assert.deepEqual(suspension, { record: 'suspended', identity, attempt, request_id })
  assert.ok(sameAttempt(step, request) && sameAttempt(start, request), 'Changed request identity or attempt')
  assert.equal(step.result_path, result_path)
  assert.equal(step.result_path, start.result_path)
  assert.equal(step.call.source, requestForm['@'].span)
  assert.equal(start.time, request.created_at)
  assert.equal(request.timeout_sec, requestForm.timeout_sec.v)
  assert.equal(request.deadline, request.created_at + request.timeout_sec)
  assert.deepEqual(request.answer_contract, requestForm.answer)
  assert.deepEqual(request.answer_contract.allowed, ['RELEASE', 'HOLD'])
  assert.deepEqual(request.reply_contract, requestForm.result)
  assert.match(request_id, validDigest)
  assert.equal(question_digest, digest(question))
  assert.equal(start.input_parts.question, question_digest)
  const refs = requestRefs(trace, request)
  assert.deepEqual(request.show.map(({ path, sha256 }) => [path, sha256]),
    refs.map(({ path, sha }) => [path, 'sha256:' + sha]), 'Frozen show differs from joined evidence')
  for (const { path, sha256: frozen } of request.show) {
    assert.equal(digest(await readRecording(root, path)), frozen, 'Changed shown evidence — ' + path)
  }
}

async function currentRequest(root, trace, { launch, env, tools }) {
  const raw = await orc(root, env, tools, ['input', 'get', launch.runId, '--state-dir', join(root, 'state')])
  const request = JSON.parse(success(raw, 'Read pending ORC request'))
  const pending = trace.run.pending_host_input
  assert.deepEqual(requestPayload(request), requestPayload(pending), 'Changed pending request')
  assert.equal(request.result_path, pending.result_path)
  assert.ok(sameAttempt(request, pending), 'Changed pending host attempt')
  return request
}

export async function checkRequest(root, trace) {
  const context = await launchContext(root)
  const fresh = await readReport(root, context)
  assert.equal(trace.run.run_id, fresh.run.run_id)
  assert.equal(trace.run.memo_offset, fresh.run.memo_offset, 'Report changed before checking the release request')
  assert.deepEqual(trace.steps, fresh.steps)
  const request = await json(root, 'request.json')
  if (fresh.run.status === 'suspended') {
    const pending = await currentRequest(root, fresh, context)
    assert.deepEqual(requestPayload(request), requestPayload(pending))
    assert.ok(sameAttempt(request, pending) && request.result_path === pending.result_path)
    request.deadline_elapsed = pending.deadline_elapsed
  }
  await checkFrozenRequest(root, fresh, request, context.requestForm)
  return request
}

function checkDecision(trace, request, reply) {
  assert.equal(trace.run.status, 'completed')
  const { variant, value } = reply?.value ?? {}
  const result = trace.run.workflow_outputs
  if (!request) {
    assert.equal(result.decision, 'hold')
    assert.equal(result.released_sha, '')
    return
  }
  const decision = variant === 'ANSWERED' && value === 'RELEASE' ? 'release' : 'hold'
  const reasons = { ANSWERED: decision === 'release' ? 'approved' : 'operator-hold',
    CANCELLED: 'cancelled', EXPIRED: 'expired' }
  assert.deepEqual(result, { decision, reason: reasons[variant],
    released_sha: decision === 'release' ? request.show[0].sha256.slice(7) : '' })
}

export async function checkSettlement(root, trace, request) {
  const rows = await readMemo(root, trace)
  const reply = one(rows.filter((row) => row.record === 'committed' && row.effect_class === 'request_input'),
    'inline host settlement')
  const step = one(trace.steps.filter((step) => step.kind === 'request_input'), 'reported settlement')
  assert.ok(sameAttempt(reply, request) && sameAttempt(step, reply))
  assert.equal(reply.result_path, request.result_path)
  assert.deepEqual(reply.depends_on, request.depends_on)
  assert.deepEqual(step.value, reply.value)
  const sorted = Object.fromEntries(Object.keys(reply.value).sort().map((key) => [key, reply.value[key]]))
  assert.equal(digest(JSON.stringify(sorted)), reply.result_digest, 'Changed inline host reply digest')
  assert.equal(step.result_digest, reply.result_digest)
  assert.deepEqual(step.host_reply, reply.host_reply)
  assert.equal(reply.host_reply.request_id, request.request_id)
  assert.equal(reply.host_reply.accept_changed_evidence, false)
  assert.deepEqual(reply.host_reply.evidence_changes, [])
  const { variant, by, value } = reply.value
  if (variant === 'EXPIRED') {
    assert.equal(reply.host_reply.origin, 'runtime')
    assert.equal(reply.host_reply.reason, 'deadline')
    assert.ok(reply.time >= request.deadline)
  } else {
    assert.ok(['ANSWERED', 'CANCELLED'].includes(variant))
    assert.ok(typeof by === 'string' && by.trim())
    assert.equal(reply.host_reply.origin, 'host')
    assert.ok(reply.time < request.deadline)
    if (variant === 'ANSWERED') assert.ok(request.answer_contract.allowed.includes(value))
  }
  return reply
}

async function launchOptions(workspace) {
  const live = workspace.live === true
  const { root } = workspace
  assert.ok(live === !workspace.env, 'Choose a trusted live launch or a closed fixture')
  const env = live ? liveEnv() : await standInEnv(workspace.env.HOME)
  const selection = live ? await selectOrc({ ...process.env, PATH: env.PATH }) : workspace.selection
  const tools = await toolsFor(root, env, selection)
  if (!live) assert.equal(tools.codex.sha, workspace.stubDigest, 'Changed fixture provider before launch')
  if (live) {
    const { code, stdout, stderr } = await invoke(tools.codex.file, ['login', 'status'], root, env)
    assert.ok(code === 0 && /Logged in using ChatGPT/i.test(stdout + stderr),
      'A trusted ChatGPT subscription login is required')
  }
  return { live, env, selection, tools }
}

async function startRun(root, env, tools, args, launch) {
  const dry = await orc(root, env, tools, ['run', ...args, '--dry-run'])
  if (dry.code !== 0) await save(join(root, 'dry-run-failure.json'), dry)
  success(dry, 'Dry run')
  assert.equal(await runIdAt(root), undefined, 'Shared state root is already in use')
  await save(join(root, 'launch.json'), launch)
  const run = orc(root, env, tools, ['run', ...args], 480000)
  while (true) {
    const done = await Promise.race([run.then(() => true), delay(75, false)])
    const runId = await runIdAt(root)
    if (runId) {
      await bindRun(root, launch, runId)
      break
    }
    if (done) break
  }
  const result = await run
  await save(join(root, 'run-cli.json'), result)
  success(result, 'ORC run')
}

export async function start(workspace) {
  const { root, job, state } = workspace
  await privateRoot(root)
  assert.equal(state, join(root, 'state'))
  assert.equal(process.version, 'v20.19.4')
  const { live, env, selection, tools } = await launchOptions(workspace)
  const mode = live ? 'live' : 'stand-in'
  const launch = { root, job, mode, selection, standInHome: live ? null : env.HOME,
    runId: null, tools, pins: await staged(root), flags: flags(!live && workspace.zeroCap ? '0' : '0.25'),
    expiryFixture: !live && workspace.expiryFixture === true, ...await compile(root, env, tools) }
  assert.deepEqual(job, await makeJob(root, (path) => readRecording(root, path)))
  const requestForm = await authoredRequest(root, launch)
  await save(join(root, 'inputs.json'), { job })
  const args = [...entry, '--input-file', 'inputs.json', '--state-dir', state, ...launch.flags]
  await startRun(root, env, tools, args, launch)
  const context = await launchContext(root)
  const trace = await readReport(root, context)
  if (trace.run.status === 'suspended') {
    const request = await currentRequest(root, trace, context)
    await checkFrozenRequest(root, trace, request, requestForm)
    await save(join(root, 'request.json'), request)
    await save(join(root, 'suspended.json'), await snapshot(root, trace))
  } else {
    checkDecision(trace)
    await save(join(root, 'completed.json'), await snapshot(root, trace))
  }
  return trace
}

async function existingSnapshot(root, name, current) {
  let saved
  try {
    saved = await json(root, name)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (saved) assert.deepEqual(current, saved, 'Changed private snapshot — ' + name)
  else await save(join(root, name), current)
}

export async function resume(root) {
  const context = await launchContext(root)
  const { launch, env, tools, requestForm } = context
  const before = await readReport(root, context)
  if (before.run.status === 'completed' && !before.steps.some((step) => step.kind === 'request_input')) {
    checkDecision(before)
    await existingSnapshot(root, 'completed.json', await snapshot(root, before))
    return before
  }
  const paused = await json(root, 'suspended.json')
  assert.equal(paused.report.run.status, 'suspended')
  await checkRetained(root, paused, before)
  const request = await json(root, 'request.json')
  await checkFrozenRequest(root, before, request, requestForm)
  const observed = await observeSettlement(root, before, request, context)
  const after = before.run.status === 'completed' ? before : await resumeRun(root, launch, env, tools)
  const reply = await checkSettlement(root, after, request)
  checkDecision(after, request, reply)
  const retained = await checkRetained(root, observed ?? paused, after)
  await checkFrozenRequest(root, after, request, requestForm)
  await existingSnapshot(root, 'completed.json', retained)
  return after
}

export async function checkedInterrupted(root, trace, request) {
  assert.equal(trace.run.status, 'completed')
  const reply = await checkSettlement(root, trace, request)
  if (reply.host_reply.origin === 'runtime') return
  const observed = await json(root, 'interrupted.json').catch((error) => {
    if (error.code === 'ENOENT') throw new Error('Missing interrupted settlement snapshot', { cause: error })
    throw error
  })
  assert.equal(observed.report.run.status, 'interrupted')
  assert.ok(observed.report.run.memo_offset < trace.run.memo_offset, 'Interrupted snapshot must precede completion')
  assert.deepEqual(await snapshot(root, observed.report), observed, 'Changed interrupted settlement snapshot')
  const prefix = await readMemo(root, observed.report)
  assert.deepEqual(prefix.at(-1), reply, 'Interrupted prefix must end with the same host settlement')
  await checkRetained(root, observed, trace)
  return observed
}

async function observeSettlement(root, before, request, context) {
  if (before.run.status === 'interrupted') {
    await checkSettlement(root, before, request)
    const observed = await snapshot(root, before)
    await existingSnapshot(root, 'interrupted.json', observed)
    return observed
  }
  if (before.run.status === 'suspended') {
    const pending = await currentRequest(root, before, context)
    assert.ok(pending.deadline_elapsed, 'Settle the release request before resuming')
  } else {
    assert.equal(before.run.status, 'completed', 'Shared run cannot be resumed')
    return checkedInterrupted(root, before, request)
  }
}

async function resumeRun(root, launch, env, tools) {
  const result = await orc(root, env, tools, ['resume', launch.runId, '--state-dir', join(root, 'state'), ...flags('0')], 120000)
  if (result.code !== 0) await save(join(root, 'resume-failure-' + randomUUID() + '.json'), result)
  success(result, 'ORC resume')
  const after = await report(root)
  assert.equal(after.run.status, 'completed')
  return after
}

function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

async function printOperatorCommands(root, trace) {
  const request = await checkRequest(root, trace)
  for (const [index, label] of ['Candidate', 'East Fit', 'West Fit', 'Motion'].entries()) {
    const { path, sha256 } = request.show[index]
    console.log(label, join(root, path), sha256)
  }
  console.log(request.question)
  console.log('Deadline', new Date(request.deadline * 1000).toISOString())
  console.log('Set OPERATOR to your attribution before settling this request.')
  const { orc: { command, prefix, invocation } } = (await json(root, 'launch.json')).tools
  const env = Object.entries(liveEnv()).map(([key, value]) => key + '=' + value)
  const cli = ['/usr/bin/env', '-i', ...env, ...invocation].map(shellQuote).join(' ')
  const state = shellQuote(join(root, 'state'))
  const run = shellQuote(trace.run.run_id)
  const id = shellQuote(request.request_id)
  const cd = 'cd ' + shellQuote(root) + ' && '
  console.log(cd + cli + ' input get ' + run + ' --state-dir ' + state)
  for (const value of ['RELEASE', 'HOLD']) {
    console.log(cd + cli + ' input answer ' + run + ' ' + id + ' --value ' +
      shellQuote(JSON.stringify(value)) + ' --by "$OPERATOR" --state-dir ' + state)
  }
  console.log(cd + cli + ' input cancel ' + run + ' ' + id + ' --by "$OPERATOR" --state-dir ' + state)
  const selector = prefix.length ? 'ORCHESTRATOR_PYTHON' : 'ORCHESTRATOR_CLI'
  console.log(['/usr/bin/env', '-i', ...env, selector + '=' + command.file, process.execPath,
    join(checkout, 'src/shared/record.js'), '--resume', root].map(shellQuote).join(' '))
}

async function main(args) {
  if (args.length === 1 && args[0] === '--live') {
    const workspace = await prepare({ live: true })
    console.log('Private recording root', workspace.root)
    const trace = await start({ ...workspace, live: true })
    if (trace.run.status === 'suspended') await printOperatorCommands(workspace.root, trace)
    else console.log(trace.run.workflow_outputs)
  } else if (args.length === 2 && args[0] === '--resume') {
    const trace = await resume(resolve(args[1]))
    console.log(trace.run.workflow_outputs)
  } else {
    throw new Error('Usage — node src/shared/record.js --live | --resume ROOT')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
