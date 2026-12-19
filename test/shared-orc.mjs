import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { summarize } from '../src/shared/arm.js'
import { makeJob, manifest, providers, roles, script, source } from '../src/shared/workspace.js'
import { sha256 } from '../src/vent/artifacts.js'
import { fixture } from './shared-cli.mjs'
import { controlPoints } from './shared-controls.mjs'

const entry = [source, '--entry-workflow', 'shared::commission', '--source-root', dirname(source),
  '--provider-externs-file', providers, '--command-boundaries-file', manifest]
const proposal = (key) => ({ points: controlPoints[key].map(([s, h]) => ({ s, h })) })
const east = proposal('east'), west = proposal('west'), both = proposal('both')

function success({ code, stdout, stderr }) {
  assert.equal(code, 0, stderr + stdout)
  return stdout
}

async function closedPath({ env, cli }) {
  await unlink(join(env.PATH, 'codex'))
  for (const name of ['codex', 'claude', 'agy', 'omp', 'pi']) {
    await assert.rejects(promisify(execFile)(name, [], { env }), { code: 'ENOENT' })
  }
  await assert.rejects(cli(['compile', ...entry]), /unavailable/)
}

async function launch({ cli, root, state, job, env }, count, code = 0) {
  await writeFile(join(root, 'inputs.json'), JSON.stringify({ job }))
  const args = [...entry, '--input-file', 'inputs.json', '--state-dir', state,
    '--no-chat', '--max-retries', '0', '--max-cost-usd', '0.25']
  if (count === 1 && !code) {
    success(await cli(['compile', ...entry]))
    success(await cli(['run', ...args, '--dry-run']))
  }
  const run = await cli(['run', ...args])
  assert.equal(run.code, code, run.stderr + run.stdout)
  const ids = await readdir(state)
  assert.equal(ids.length, 1)
  const report = JSON.parse(success(await cli(['report', '--runs-root', state, '--run-id', ids[0], '--format', 'json'])))
  const calls = (await readFile(join(env.HOME, 'starts.jsonl'), 'utf8')).split('\n').filter(Boolean).map(JSON.parse)
  assert.equal(calls.length, count)
  assert.equal(report.steps.filter((s) => s.kind === 'provider').length, count)
  return { ...report, calls }
}

function arrays(prompt) {
  return prompt.split('\n').filter((line) => line.startsWith('[')).map(JSON.parse)
}

async function projections(root, steps, round) {
  return Promise.all(roles.map(async (role) => {
    const workspace = join('artifacts', round, role)
    const checks = steps.filter((s) => s.call.workspace === workspace)
    assert.equal(checks.length, 1)
    const { measurement, summary } = checks[0].value
    const bytes = await readFile(join(root, measurement.path))
    assert.equal(sha256(bytes), measurement.sha)
    assert.deepEqual(summary, summarize(role, JSON.parse(bytes).result))
    return summary
  }))
}

async function passing(workspace, sequence) {
  const { root, job, state, cli } = workspace
  const { run, steps, calls } = await launch(workspace, sequence.length)
  assert.equal(run.status, 'suspended')
  assert.deepEqual(steps.filter((s) => s.kind === 'request_input').map((s) => s.status), ['suspended'])
  assert.equal(steps.filter((s) => s.call.command === 'stock').length, 1)
  assert.equal(steps.filter((s) => s.call.command === 'form').length, sequence.length)
  assert.equal(steps.length, 6 + 6 * sequence.length)
  const rounds = ['stock', 'first', 'revision'].slice(0, sequence.length + 1)
  assert.deepEqual(steps.filter((s) => s.call.command === 'attest').map((s) => s.value), rounds.map(() => true))
  const summaries = await Promise.all(rounds.map((round) => projections(root, steps, round)))
  for (const [index, { stdin, path }] of calls.entries()) {
    const expected = [job.briefs, summaries[index]]
    if (index) expected.push(sequence[index - 1].points)
    assert.deepEqual(arrays(stdin), expected)
    const locator = relative(root, path)
    assert.ok(stdin.includes(locator))
    const publicText = stdin.replaceAll(locator, '').split('\n').filter((line) => !line.startsWith('[')).join('\n')
    for (const [s, h] of controlPoints.both) assert.doesNotMatch(publicText, new RegExp(s + '\\s*,\\s*' + h))
    assert.ok(!publicText.includes(root))
    assert.doesNotMatch(publicText, /artifacts\/|[0-9a-f]{64}|\.glb\b|\.mjs\b|\.json\b/)
  }
  if (calls.length === 2) {
    assert.notDeepEqual(summaries[0][2], summaries[1][2])
    assert.deepEqual(summaries[1].map((s) => s.passed), sequence[0] === east ? [true, false, true] : [false, true, true])
  }
  if (sequence[0] === west) {
    const finished = (role) => steps.find((s) => s.call.workspace === join('artifacts', 'first', role)).completed_at
    assert.ok(finished('west') < finished('east'))
  }
  const request = JSON.parse(success(await cli(['input', 'get', run.run_id, '--state-dir', state])))
  const asset = steps.filter((s) => s.call.command === 'form').at(-1).value.asset
  const paths = [asset.glb, ...roles.map((role) => steps.find((s) =>
    s.call.workspace === join('artifacts', asset.round, role)).value.measurement)]
  assert.deepEqual(request.show.map(({ path, sha256 }) => [path, sha256]), paths.map((ref) => [ref.path, 'sha256:' + ref.sha]))
  assert.equal(request.timeout_sec, 3600)
  assert.equal(sha256(await readFile(join(root, asset.glb.path))), asset.glb.sha)
  assert.ok(request.question.includes(asset.glb.sha))
  assert.deepEqual(arrays(request.question), [summaries.at(-1)])
}

async function check(name, sequence, test) {
  const workspace = await fixture(sequence)
  try {
    await test(workspace, sequence)
    console.log('ok', name)
  } finally {
    for (const dir of [workspace.root, workspace.env.HOME]) await rm(dir, { recursive: true, force: true })
  }
}

// Alter the private command before compilation, preserving its frozen closure.
async function alterInspector(workspace, change) {
  const { root } = workspace
  const file = join(root, script)
  const tool = await readFile(file, 'utf8')
  const edited = change.measurement
    ? tool.replace('const summary = summarize(role, result)', change.measurement + '\n  $&')
    : tool + '\nif (command === "inspect") {\n' + change +
      '\nawait writeFile(join(targetDirectory, basename(target)), JSON.stringify(result))\n}\n'
  assert.notEqual(edited, tool)
  await writeFile(file, edited)
  workspace.job = await makeJob(root, (file) => readFile(join(root, file)))
}

async function outOfOrder(workspace, sequence) {
  await alterInspector(workspace, `
    if (role === 'east' && asset.round === 'first') {
      const memo = target.split('/effects/')[0] + '/memo.jsonl'
      const until = Date.now() + 30000
      while (!(await readPrivate(memo)).includes('artifacts/first/west/attempt-')) {
        assert.ok(Date.now() < until, 'No committed West result')
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }`)
  await passing(workspace, sequence)
}

function stopped(reason, effects, change) {
  return async (workspace, sequence) => {
    if (change) await alterInspector(workspace, change)
    const { run, steps } = await launch(workspace, sequence.length)
    assert.equal(run.status, 'completed')
    const decision = reason === 'identity-mismatch' ? 'invalid' : 'hold'
    assert.deepEqual(run.workflow_outputs, { decision, reason, released_sha: '' })
    assert.equal(steps.length, effects)
    assert.ok(steps.every((s) => s.kind !== 'request_input'))
  }
}

async function malformed(workspace) {
  const { run, steps } = await launch(workspace, 1, 1)
  assert.equal(run.status, 'failed')
  assert.equal(steps.length, 6)
  assert.equal(steps.at(-1).kind, 'provider')
  assert.equal(steps.at(-1).status, 'failed')
  assert.ok(!run.workflow_outputs)
}

await Promise.all([
  check('corrupt digest blocks designer', [], stopped('identity-mismatch', 5,
    "if (role === 'east') result.measurement.sha = '0'.repeat(64)")),
  check('substituted reference blocks release', [both], stopped('identity-mismatch', 11, `
    if (role === 'east' && asset.round === 'first') {
      const { readdir } = await import('node:fs/promises')
      const [attempt] = await readdir(join(root, 'artifacts/stock/east'))
      result.measurement = JSON.parse(await readPrivate(join('artifacts/stock/east', attempt, 'bundle.json'))).measurement
    }`)),
])
await check('closed PATH', [], closedPath)
await Promise.all([
  check('one spare', [both], passing),
  check('one revision', [east, both], passing),
  check('West first, finishing out of order', [west, both], outOfOrder),
])
await Promise.all([
  check('exhausted', [east, west], stopped('revision-exhausted', 17)),
  check('unformable', [{ points: [{ s: 1, h: 53 }, { s: 2, h: -53 }] }], stopped('unformable-arm', 7)),
  check('malformed bundle', [{ points: [{ s: 10 }] }], malformed),
])
await Promise.all([
  check('unresolved', [], stopped('unresolved-clearance', 5,
    { measurement: "if (role === 'west') result.reason = 'unresolved'" })),
  check('premise', [], stopped('failed-premise', 5,
    { measurement: "if (role === 'east') result.reason = 'failed-premise'" })),
  check('motion', [east], stopped('motion-failed', 11, {
    measurement: "if (role === 'motion' && asset.round === 'first') Object.assign(result, { passed: false, reason: 'motion-quality' })",
  })),
  check('absent certified bound', [both], stopped('identity-mismatch', 11,
    "if (role === 'east' && asset.round === 'first') result.summary.minimum_lower_mm = []")),
  check('changed role', [both], stopped('identity-mismatch', 11,
    "if (role === 'east' && asset.round === 'first') result.role = result.summary.role = 'west'")),
])
