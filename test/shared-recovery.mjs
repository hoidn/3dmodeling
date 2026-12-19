import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { checkedInterrupted, checkRequest, checkRetained, readMemo, report, resume, selectOrc, snapshot, start } from '../src/shared/record.js'
import { fixture } from './shared-cli.mjs'
import { controlPoints } from './shared-controls.mjs'
import { makeJob, manifest, script, source } from '../src/shared/workspace.js'

const both = { points: controlPoints.both.map(([s, h]) => ({ s, h })) }

async function check(name, test, sequence = [both], settings) {
  const workspace = await fixture(sequence, settings)
  try {
    await test(workspace)
    console.log('ok', name)
  } finally {
    if (process.env.SHARED_KEEP_TEST !== name) {
      for (const path of [workspace.root, workspace.env.HOME]) await rm(path, { recursive: true, force: true })
    } else {
      console.log(workspace.root)
    }
  }
}

async function answer(workspace, trace, requestId, value, code = 0, reason) {
  const result = await workspace.cli(['input', 'answer', trace.run.run_id, requestId, '--value', JSON.stringify(value),
    '--by', 'offline-operator', '--state-dir', workspace.state])
  assert.equal(result.code, code, result.stderr + result.stdout)
  if (reason) assert.ok(result.stderr.includes(reason), result.stderr)
}

async function refused(workspace, before, requestId, reason) {
  await answer(workspace, before, requestId, 'RELEASE', 2, reason)
  const after = await report(workspace.root)
  assert.equal(after.run.status, 'suspended')
  assert.equal(after.run.memo_offset, before.run.memo_offset)
  assert.deepEqual(await readMemo(workspace.root, after), await readMemo(workspace.root, before))
}

async function outcome(workspace, before, request, variant, decision, reason) {
  const final = await resume(workspace.root)
  assert.equal(final.run.run_id, before.run.run_id)
  assert.deepEqual(final.run.workflow_outputs, { decision, reason,
    released_sha: decision === 'release' ? request.show[0].sha256.slice(7) : '' })
  const step = final.steps.find((step) => step.kind === 'request_input')
  assert.equal(step.value.variant, variant)
  assert.equal(step.host_reply.request_id, request.request_id)
  assert.equal(step.host_reply.accept_changed_evidence, false)
  assert.deepEqual(step.host_reply.evidence_changes, [])
  assert.equal((await workspace.starts()).length, 1)
  const observed = await checkedInterrupted(workspace.root, final, request)
  if (variant === 'EXPIRED') {
    assert.equal(observed, undefined)
    await assert.rejects(access(join(workspace.root, 'interrupted.json')), { code: 'ENOENT' })
  } else {
    assert.equal(observed.report.run.status, 'interrupted')
    assert.deepEqual(await resume(workspace.root), final)
  }
}

async function frozenEvidence(workspace) {
  const { root } = workspace
  const before = await start(workspace)
  const request = await checkRequest(root, before)
  await refused(workspace, before, 'sha256:' + '0'.repeat(64), 'host_input_stale')
  for (const { path } of request.show) {
    const file = join(root, path)
    const bytes = await readFile(file)
    await writeFile(file, Buffer.concat([bytes, Buffer.from('changed')]))
    await refused(workspace, before, request.request_id, 'shown_evidence_changed')
    await assert.rejects(checkRequest(root, before), /Changed shown evidence/)
    await writeFile(file, bytes)
  }
  const file = join(root, request.show[1].path)
  await rename(file, file + '.saved')
  await refused(workspace, before, request.request_id, 'effect_input_diverged')
  await assert.rejects(checkRequest(root, before), { code: 'ENOENT' })
  await rename(file + '.saved', file)
  await answer(workspace, before, request.request_id, 'RELEASE')
  assert.equal((await report(root)).run.status, 'interrupted')
  const settled = await report(root)
  const shown = join(root, request.show[0].path)
  const original = await readFile(shown)
  await writeFile(shown, Buffer.concat([original, Buffer.from('changed after answer')]))
  await assert.rejects(resume(root), /Changed committed artifact/)
  assert.equal((await report(root)).run.memo_offset, settled.run.memo_offset)
  await writeFile(shown, original)
  const suspended = JSON.parse(await readFile(join(root, 'suspended.json')))
  const usage = join(root, suspended.attempts[0].usagePath)
  const usageBytes = await readFile(usage)
  await writeFile(usage, Buffer.concat([usageBytes, Buffer.from('\n')]))
  await assert.rejects(resume(root), /Changed provider attempts or usage/)
  assert.equal((await report(root)).run.memo_offset, settled.run.memo_offset)
  await writeFile(usage, usageBytes)
  await outcome(workspace, before, request, 'ANSWERED', 'release', 'approved')
}

async function operatorHold(workspace) {
  const before = await start(workspace)
  const request = await checkRequest(workspace.root, before)
  await answer(workspace, before, request.request_id, 'HOLD')
  assert.equal((await report(workspace.root)).run.status, 'interrupted')
  await outcome(workspace, before, request, 'ANSWERED', 'hold', 'operator-hold')
}

async function cancel(workspace) {
  const before = await start(workspace)
  const request = await checkRequest(workspace.root, before)
  const result = await workspace.cli(['input', 'cancel', before.run.run_id, request.request_id, '--by',
    'offline-operator', '--state-dir', workspace.state])
  assert.equal(result.code, 0, result.stderr)
  assert.equal((await report(workspace.root)).run.status, 'interrupted')
  await outcome(workspace, before, request, 'CANCELLED', 'hold', 'cancelled')
}

async function bypassInterrupted(workspace, action) {
  const { root, state, cli } = workspace
  const before = await start(workspace)
  const request = await checkRequest(root, before)
  const settle = await cli(['input', action, before.run.run_id, request.request_id,
    ...(action === 'answer' ? ['--value', '"HOLD"'] : []), '--by', 'offline-operator', '--state-dir', state])
  assert.equal(settle.code, 0, settle.stderr)
  const finish = await cli(['resume', before.run.run_id, '--state-dir', state,
    '--no-chat', '--max-retries', '0', '--max-cost-usd', '0'])
  assert.equal(finish.code, 0, finish.stderr)
  assert.equal((await report(root)).run.status, 'completed')
  await assert.rejects(resume(root), /Missing interrupted settlement snapshot/)
  await assert.rejects(access(join(root, 'completed.json')), { code: 'ENOENT' })
  const completed = await report(root)
  const forged = await snapshot(root, completed)
  forged.report.run.status = 'interrupted'
  await writeFile(join(root, 'interrupted.json'), JSON.stringify(forged))
  await assert.rejects(resume(root), /Interrupted snapshot must precede completion/)
}

async function rejectShadow(workspace) {
  const { root, state, selection, env } = workspace
  const { stdout } = await promisify(execFile)(selection.pythonFile,
    ['-I', '-c', 'import site; print(site.getusersitepackages())'], { cwd: root, env })
  const userSite = stdout.trim()
  assert.ok(userSite.startsWith(env.HOME + '/'))
  for (const directory of [root, userSite]) {
    const shadow = join(directory, 'orchestrator')
    await mkdir(shadow, { recursive: true })
    await writeFile(join(shadow, '__init__.py'), 'raise RuntimeError("shadow ORC loaded")\n')
  }
  const trace = await start(workspace)
  assert.equal(trace.run.status, 'suspended')
  assert.equal((await report(root)).run.status, 'suspended')
  const pending = await workspace.cli(['input', 'get', trace.run.run_id, '--state-dir', state])
  assert.equal(pending.code, 0, pending.stderr)
}

async function selectorCases() {
  const installed = await selectOrc(process.env)
  const launchers = await mkdtemp(join(tmpdir(), 'shared-orc-launchers-'))
  const python = basename(installed.pythonFile)
  const path = [launchers, dirname(installed.pythonFile)].join(delimiter)
  try {
    const command = join(launchers, 'orchestrator')
    await writeFile(command, `#!/usr/bin/env ${python}
import sys
assert sys.flags.isolated, 'ORC console script needs isolated Python'
from orchestrator.cli.main import entry
raise SystemExit(entry())
`, { mode: 0o700 })
    await symlink(command, join(launchers, 'named-orc'))
    await check('PATH console script and recorder use isolated Python', async (workspace) => {
      assert.equal(workspace.env.ORCHESTRATOR_CLI, command)
      await rejectShadow(workspace)
      const launch = JSON.parse(await readFile(join(workspace.root, 'launch.json')))
      assert.deepEqual(launch.tools.orc.invocation, [installed.pythonFile, '-I', command])
    }, [both], { PATH: path })
    const entry = [source, '--entry-workflow', 'shared::commission', '--source-root', dirname(source),
      '--provider-externs-file', 'workflows/shared/providers.json', '--command-boundaries-file', manifest]
    await check('named CLI takes priority over Python', async (workspace) => {
      assert.equal(workspace.env.ORCHESTRATOR_CLI, join(launchers, 'named-orc'))
      const compiled = await workspace.cli(['compile', ...entry])
      assert.equal(compiled.code, 0, compiled.stderr)
    }, [], { PATH: path, ORCHESTRATOR_CLI: 'named-orc', ORCHESTRATOR_PYTHON: 'missing-python' })
    await check('named Python resolves before closing PATH', async (workspace) => {
      assert.equal(workspace.env.ORCHESTRATOR_PYTHON, installed.pythonFile)
      const compiled = await workspace.cli(['compile', ...entry])
      assert.equal(compiled.code, 0, compiled.stderr)
    }, [], { PATH: path, ORCHESTRATOR_PYTHON: python })
  } finally {
    await rm(launchers, { recursive: true, force: true })
  }
}

async function expire(workspace) {
  const file = join(workspace.root, source)
  const original = await readFile(file, 'utf8')
  await writeFile(file, original.replace(':timeout-sec 3600', ':timeout-sec 5'))
  workspace.expiryFixture = true
  const before = await start(workspace)
  const request = await checkRequest(workspace.root, before)
  assert.equal(request.timeout_sec, 5)
  assert.equal(request.deadline, request.created_at + 5)
  await delay(Math.max(0, request.deadline * 1000 - Date.now() + 100))
  await refused(workspace, before, request.request_id, 'host_input_deadline_elapsed')
  await outcome(workspace, before, request, 'EXPIRED', 'hold', 'expired')
}

async function stageFault(workspace) {
  const { root } = workspace
  const fault = 'workflows/shared/shared-fault.mjs'
  await copyFile(new URL('./shared-fault.mjs', import.meta.url), join(root, fault))
  const commands = JSON.parse(await readFile(join(root, manifest)))
  commands.shared_closure.push(fault)
  await writeFile(join(root, manifest), JSON.stringify(commands))
  const tool = await readFile(join(root, script), 'utf8')
  await writeFile(join(root, script), tool + '\nawait import("./shared-fault.mjs")\n')
  workspace.job = await makeJob(root, (path) => readFile(join(root, path)))
}

async function waitFor(path) {
  const until = Date.now() + 30000
  while (true) {
    try {
      await access(path)
      return
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      assert.ok(Date.now() < until, 'Timed out waiting for ' + path)
      await delay(50)
    }
  }
}

async function savedReport(workspace, name) {
  const trace = await report(workspace.root)
  await writeFile(join(workspace.root, name + '.json'), JSON.stringify(trace), { mode: 0o600 })
  return trace
}

async function recoverInspector(workspace) {
  const { root, state, cli } = workspace
  await stageFault(workspace)
  const stopped = assert.rejects(start(workspace), /ORC run failed/)
  await waitFor(join(root, 'fault-ready'))
  const before = await savedReport(workspace, 'before-fault')
  assert.equal(before.run.status, 'running')
  const prefix = await snapshot(root, before)
  await writeFile(join(root, 'fault-observed'), '', { flag: 'wx' })
  await stopped
  const failed = await savedReport(workspace, 'after-fault')
  assert.equal(failed.run.status, 'failed')
  const retained = await checkRetained(root, prefix, failed)
  const step = failed.steps.find((step) => step.status === 'failed')
  assert.equal(step.call.workspace, 'artifacts/first/motion')
  assert.equal(step.attempt, 1)
  const rejectedPath = join(failed.run.run_root, step.result_path)
  const rejected = await readFile(rejectedPath)
  assert.ok(!Object.hasOwn(JSON.parse(rejected), 'measurement'))
  const result = await cli(['resume', failed.run.run_id, '--state-dir', state,
    '--no-chat', '--max-retries', '0', '--max-cost-usd', '0'])
  assert.equal(result.code, 0, result.stderr)
  const after = await savedReport(workspace, 'after-recovery')
  assert.equal(after.run.run_id, failed.run.run_id)
  assert.equal(after.run.status, 'suspended')
  await checkRetained(root, retained, after)
  assert.deepEqual(await readFile(rejectedPath), rejected)
  const newSteps = (await readMemo(root, after)).filter((row) => row.record === 'started')
    .slice((await readMemo(root, failed)).filter((row) => row.record === 'started').length)
  assert.deepEqual(newSteps.map((row) => row.attempt), [2, 1, 1])
  assert.equal(newSteps[0].identity, step.identity)
  assert.equal(after.steps.find((step) => step.identity === newSteps[1].identity).call.command, 'attest')
  assert.equal(newSteps[2].host_request.request_id, after.run.pending_host_input.request_id)
  assert.equal((await workspace.starts()).length, 1)
}

async function providerRefusal(workspace, reason, starts) {
  const { root, state, cli } = workspace
  await assert.rejects(start(workspace), /ORC run failed/)
  const transport = JSON.parse(await readFile(join(root, 'run-cli.json')))
  assert.ok(transport.stderr.includes(reason), transport.stderr)
  const entries = await readdir(state, { withFileTypes: true })
  const id = entries.find((entry) => entry.isDirectory()).name
  const result = await cli(['report', '--runs-root', state, '--run-id', id, '--format', 'json'])
  assert.equal(result.code, 0, result.stderr)
  const trace = JSON.parse(result.stdout)
  assert.equal(trace.steps.filter((step) => step.kind === 'provider').length, starts)
  assert.equal(trace.steps.filter((step) => step.call.command === 'form').length, 0)
  assert.ok(!trace.run.workflow_outputs)
  assert.equal((await workspace.starts()).length, starts)
  for (const name of ['suspended.json', 'completed.json', 'index.html']) {
    await assert.rejects(access(join(root, name)), { code: 'ENOENT' })
  }
}

async function directHold(workspace) {
  const trace = await start(workspace)
  assert.equal(trace.run.status, 'completed')
  assert.deepEqual(trace.run.workflow_outputs, { decision: 'hold', reason: 'unformable-arm', released_sha: '' })
  assert.deepEqual(await resume(workspace.root), trace)
}

await check('no arguments never launches', async ({ root, state, env, starts }) => {
  await assert.rejects(promisify(execFile)(process.execPath, [new URL('../src/shared/record.js', import.meta.url).pathname],
    { cwd: root, env }), /Usage/)
  assert.deepEqual(await readdir(state), [])
  assert.deepEqual(await starts(), [])
}, [])

await selectorCases()
await Promise.all([
  check('workspace shadow cannot replace ORC', rejectShadow),
  check('raw answer resume requires interrupted evidence', (workspace) => bypassInterrupted(workspace, 'answer')),
  check('raw cancellation resume requires interrupted evidence', (workspace) => bypassInterrupted(workspace, 'cancel')),
])
await Promise.all([
  check('frozen evidence and RELEASE', frozenEvidence),
  check('HOLD', operatorHold),
  check('cancel', cancel),
  check('expiry', expire),
])
await Promise.all([
  check('failed inspector resumes retained work', recoverInspector),
  check('zero initial cap', (workspace) => {
    workspace.zeroCap = true
    return providerRefusal(workspace, 'spend_cap_reached', 0)
  }, []),
  check('failed transport', (workspace) => providerRefusal(workspace, 'provider_exit_nonzero', 1),
    [{ __fault: 'transport' }]),
  check('malformed proposal', (workspace) => providerRefusal(workspace, 'provider_result_invalid', 1),
    [{ points: [{ s: 10 }] }]),
  check('changed closure after provider starts', (workspace) => providerRefusal(workspace, 'frozen_closure_changed', 1),
    [{ __fault: 'closure', proposal: both }]),
  check('direct hold', directHold, [{ points: [{ s: 1, h: 53 }, { s: 2, h: -53 }] }]),
])
