import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { readPrivate, sha256 } from '../vent/artifacts.js'
import { buildVent } from '../vent/build.js'
import { fit } from '../vent/fit.js'
import { motion } from '../vent/motion.js'
import { timing } from '../vent/verify.js'
import { form, summarize } from './arm.js'
import { checkRequest, checkedInterrupted, checkedReport, checkRetained, checkSettlement, readMemo,
  readRecording, snapshot } from './record.js'
import { manifest, providers, recipe, roles, rounds, source } from './workspace.js'

const policy = { model: 'gpt-6-luna', effort: 'high', timeout_sec: 180 }
const digest = (bytes) => 'sha256:' + sha256(bytes)
const canonical = (value) => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item)
const valueDigest = (value) => digest(canonical(value))
const json = async (read, path) => JSON.parse(await read(path))

function single(items, label) {
  assert.equal(items.length, 1, 'Expected one ' + label)
  return items[0]
}

function frozenFiles(commands, files) {
  return Object.fromEntries(commands.shared_closure.map((path) => {
    const key = JSON.stringify(['workspace', path, null])
    if (Object.hasOwn(files, path)) return [key, { kind: 'file', digest: 'sha256:' + files[path] }]
    const entries = Object.entries(files).filter(([file]) => file.startsWith(path + '/')).sort(([a], [b]) =>
      a < b ? -1 : Number(a > b))
    assert.ok(entries.length)
    const children = entries.map(([file, sha]) => ({
      path: file.slice(path.length + 1), kind: 'file', digest: 'sha256:' + sha,
    }))
    return [key, { kind: 'directory', digest: valueDigest(children) }]
  }))
}

async function authority(read, trace, launch) {
  assert.equal(launch.runId, trace.run.run_id)
  assert.match(launch.runId, /^\d{8}T\d{6}Z-[a-z0-9]+$/)
  const runPath = join('state', launch.runId)
  const sourceText = (await read(source)).toString('utf8')
  const authored = (await readPrivate(source)).toString('utf8')
  assert.equal(sourceText, launch.expiryFixture ? authored.replace(':timeout-sec 3600', ':timeout-sec 5') : authored,
    'Unknown authored workflow')
  assert.equal(launch.pins.sourceSha, sha256(sourceText))
  assert.equal(launch.pins.providersSha, sha256(await readPrivate(providers)))
  assert.deepEqual(await json(read, providers), { 'providers.designer': 'codex' })
  const { manifestSha, files, node } = await recipe()
  assert.deepEqual({ manifestSha, files, node }, {
    manifestSha: launch.pins.manifestSha, files: launch.pins.files, node: launch.pins.node,
  }, 'Changed local or recorded command recipe')
  const programBytes = await read(join(runPath, 'closed_program.json'))
  assert.equal(sha256(programBytes), launch.compiled.sha, 'Changed run program')
  const header = await json(read, join(runPath, 'run.json'))
  const implementation = frozenFiles(await json(read, manifest), files)
  const { frozen_closures } = header
  assert.deepEqual(frozen_closures.map(({ boundary }) => boundary).sort(), ['attest', 'form', 'inspect', 'stock'])
  for (const { files } of frozen_closures) assert.deepEqual(files, implementation, 'Changed frozen implementation')
  const stockInput = { job: launch.job }
  assert.equal(header.input_digest, valueDigest(stockInput), 'Changed run input digest')
  return { launch, sourceText, runPath, program: JSON.parse(programBytes), implementation }
}

function authoredSite(sourceText, root, locator, form) {
  const offset = sourceText.indexOf(form)
  assert.ok(offset >= 0 && sourceText.indexOf(form, offset + form.length) < 0, 'Ambiguous authored form')
  const lines = sourceText.slice(0, offset).split('\n')
  const line = lines.length
  const column = lines.at(-1).length + 1
  const suffix = ':' + line + ':' + column
  assert.ok([join(root, source) + suffix, source + suffix].includes(locator), 'Changed effect source')
  return { line, column }
}

function formCalls(value) {
  if (!value || typeof value !== 'object') return []
  if (value.k === 'call' && value.callee.startsWith('procedure:shared::form_arm[')) return [value.frame]
  return Object.values(value).flatMap(formCalls)
}

function templates(value) {
  if (!value || typeof value !== 'object') return []
  if (typeof value.template === 'string' && Array.isArray(value.fills)) return [value.template]
  return Object.values(value).flatMap(templates)
}

function scopeFor(program) {
  function site(procedure, key) {
    const choices = program.sites.filter(([owner, slot]) =>
      owner.startsWith('procedure:shared::' + procedure + '[') && (!key || slot === key))
    assert.ok(choices.length, 'Missing compiled effect site')
    return choices.map(([owner]) => owner)
  }
  const [assess] = site('assess', 'verified')
  const [inspect] = site('inspect_three', 'par-map:role[*] / #1')
  const [design] = site('design_arm', 'proposal')
  const [revise] = site('revise', 'proposal')
  const forms = { first: single(formCalls(program.definitions[design].body), 'design form call'),
    revision: single(formCalls(program.definitions[revise].body), 'revision form call') }
  const prompts = Object.fromEntries(Object.entries({ first: design, revision: revise, release: 'procedure:shared::ask_release' })
    .map(([key, owner]) => [key, single(templates(program.definitions[owner].body), key + ' prompt')]))
  const base = 'workflow:shared::commission'
  const first = base + ' / then / CHANGE / #1=' + design
  const revision = first + ' / BUILT / then / CHANGE / #1=' + revise
  const stages = { stock: base + ' / then', first: first + ' / BUILT / then',
    revision: revision + ' / BUILT / then' }
  return { base, proposals: { first, revision }, forms, assess, inspect, stages, prompts }
}

function startFor(rows, commit) {
  const started = single(rows.filter((row) => row.record === 'started' && row.identity === commit.identity &&
    row.attempt === commit.attempt), 'matching effect start')
  for (const key of ['input_digest', 'input_parts', 'implementation_files', 'result_path']) {
    assert.deepEqual(commit[key], started[key], 'Changed effect input')
  }
  return started
}

function commandScope(scopes, round, kind, role) {
  if (kind === 'stock') return [scopes.base + ' / stock']
  if (kind === 'form') return [scopes.proposals[round] + ' / ' + scopes.forms[round] + ' / #1']
  const assessed = scopes.stages[round] + ' / #1=' + scopes.assess
  if (kind === 'attest') return [assessed + ' / verified']
  return [assessed + ' / checks=' + scopes.inspect + ' / par-map:role[' + roles.indexOf(role) + '] / #1']
}

function effectReader(root, read, trace, memo, authority) {
  const { sourceText, runPath, implementation, program, launch: { job } } = authority
  const scopes = scopeFor(program)
  const commits = memo.filter(({ record }) => record === 'committed')
  const publicSteps = []
  const seen = new Set()
  const first = Math.min(...trace.steps.map(({ started_at }) => Date.parse(started_at)).filter(Number.isFinite))
  assert.equal(commits.length, trace.steps.length, 'Unreported or extra commits')
  assert.equal(new Set(commits.map(({ identity }) => identity)).size, commits.length, 'Repeated committed effect')
  assert.equal(new Set(trace.steps.map(({ identity }) => identity)).size, trace.steps.length, 'Duplicate report effect')

  function take(identities, kind, form, round, role, dependencies) {
    const row = single(trace.steps.filter(({ identity }) => identities.includes(identity)), kind + ' effect')
    const commit = single(commits.filter(({ identity }) => row.identity === identity), kind + ' commit')
    assert.equal(row.kind, kind)
    assert.equal(row.effect_class, kind)
    const { started, path } = checkEffect(row, commit, memo, runPath, dependencies, seen)
    const coords = authoredSite(sourceText, root, row.call.source, form)
    const step = { kind, role, round, ...coords, attempt: row.attempt, inputDigest: commit.input_digest,
      resultDigest: row.result_digest, artifactDigest: null, startMs: null, endMs: null, points: null, reason: null }
    if (Number.isFinite(first)) Object.assign(step, timing(row, first))
    checkTiming(row, commit, started)
    publicSteps.push(step)
    seen.add(row.identity)
    return { row, commit, step, path }
  }

  async function command(kind, round, expected, dependencies, role = null) {
    const checked = take(commandScope(scopes, round, kind, role), 'command', '(command-result ' + kind + ' ',
      round, role, dependencies)
    const { row, commit, step, path } = checked
    step.kind = kind
    const workspace = role ? join('artifacts', round, role) : null
    assert.equal(row.call.command, kind)
    assert.equal(row.call.workspace ?? null, workspace)
    assert.deepEqual(commit.implementation_files, implementation)
    await checkCommand(read, commit, path, workspace, job, kind, expected)
    return checked
  }

  function designer(round, dependencies) {
    const prompt = round === 'first' ? 'design' : 'redesign'
    return take([scopes.proposals[round] + ' / proposal'], 'provider',
      '(provider-result providers.designer :model "' + policy.model + '" :effort "' + policy.effort +
      '" :timeout-sec ' + policy.timeout_sec + '\n                       :prompt (' + prompt + ' ',
    round, 'designer', dependencies)
  }

  function host(round, dependencies, role) {
    const identity = scopes.stages[round] + ' / #1=' + scopes.assess +
      ' / then / then / answer=procedure:shared::ask_release / reply'
    return take([identity], 'request_input', '(request-input (release ', round, role, dependencies)
  }

  function finished() {
    assert.equal(seen.size, commits.length, 'Unexpected effect for recorded outcome')
    return publicSteps
  }

  return { command, designer, host, finished, prompts: scopes.prompts }
}

function checkEffect(row, commit, memo, runPath, dependencies, seen) {
  const started = startFor(memo, commit)
  assert.ok(!seen.has(row.identity), 'Reused effect identity')
  assert.equal(row.status, 'completed')
  for (const key of ['attempt', 'effect_class', 'result_path', 'result_digest', 'value']) {
    assert.deepEqual(row[key], commit[key], 'Changed reported commit')
  }
  assert.deepEqual(commit.depends_on, [...new Set(dependencies)].sort(), 'Wrong effect dependencies')
  assert.ok(dependencies.every((identity) => seen.has(identity)), 'Dependency has not been checked')
  assert.equal(commit.input_digest, valueDigest(commit.input_parts), 'Wrong committed input digest')
  assert.equal(commit.result_path, join('effects', sha256(row.identity), 'attempt-' + row.attempt, 'result.json'))
  return { started, path: join(runPath, commit.result_path) }
}

function checkTiming(row, commit, started) {
  for (const [timestamp, seconds] of [[row.started_at, started.time], [row.completed_at, commit.time]]) {
    if (Number.isFinite(Date.parse(timestamp))) {
      assert.ok(Math.abs(Date.parse(timestamp) - seconds * 1000) <= 1,
        'Reported timing differs from memo')
    }
  }
}

async function checkCommand(read, commit, path, workspace, job, kind, expected) {
  const body = await read(join(dirname(path), 'inputs.json'))
  assert.equal(commit.input_parts.document, digest(body), 'Changed command document')
  assert.deepEqual(JSON.parse(body), { job, ...expected }, 'Unexpected command inputs')
  assert.equal(commit.input_parts.argv, valueDigest(['node', job.script, kind]), 'Wrong command invocation')
  assert.equal(commit.input_parts.launch_cwd ?? null, workspace && valueDigest(workspace), 'Wrong command workspace')
  assert.equal(commit.input_parts.implementation_files, valueDigest(commit.implementation_files))
  await checkBundle(read, path, commit)
}

async function checkBundle(read, path, commit) {
  const bytes = await read(path)
  assert.equal(digest(bytes), commit.result_digest, 'Changed result bundle')
  const original = JSON.parse(bytes, (_, value) => Object.is(value, -0) ? 0 : value)
  assert.deepEqual(original, commit.value, 'Wrong original result bundle')
  return bytes
}

async function evidence(read, slot, name, ref) {
  const attempt = basename(dirname(ref.path))
  assert.match(attempt, /^attempt-[A-Za-z0-9]{6}$/, 'Unexpected artifact attempt')
  assert.equal(ref.path, join('artifacts', slot, attempt, name), 'Wrong artifact slot')
  const bytes = await read(ref.path)
  assert.equal(sha256(bytes), ref.sha, 'Changed artifact')
  return bytes
}

async function localBundle(read, ref, commit) {
  await checkBundle(read, join(dirname(ref.path), 'bundle.json'), commit)
}

function assetLineage(job, round, stock_sha, proposal_sha = '') {
  return { round, briefs_sha: job.briefs_sha, recipe_sha: job.recipe_sha, stock_sha, proposal_sha }
}

async function stockEvidence(reader, read, job) {
  const { row, step, commit } = await reader.command('stock', 'stock', {}, [])
  const asset = row.value
  const { glb } = asset
  assert.deepEqual(asset, { ...assetLineage(job, 'stock', glb.sha), glb })
  const bytes = await evidence(read, 'stock', 'vent.glb', glb)
  assert.ok(bytes.equals(await buildVent()), 'Stock export is not reproducible')
  await localBundle(read, glb, commit)
  step.artifactDigest = glb.sha
  return { asset, bytes, dependencies: [row.identity], forms: [], proposals: [], points: [] }
}

async function submitted(read, checked, template, rules, briefs, checks, previous) {
  const { row, commit, path, step } = checked
  assert.equal(row.call.provider, 'codex')
  assert.deepEqual(row.call.policy, policy)
  assert.deepEqual(commit.implementation_files, {})
  assert.equal(commit.input_parts.policy, valueDigest(policy))
  const bundle = await checkBundle(read, path, commit)
  const { points } = row.value
  assert.ok(Array.isArray(points))
  for (const { s, h } of points) {
    assert.ok(typeof s === 'number' && typeof h === 'number', 'Wrong proposal points')
  }
  assert.deepEqual(row.value, { points: points.map(({ s, h }) => ({ s, h })) })
  const prompt = await read(join(dirname(path), 'prompt.txt'))
  const text = prompt.toString('utf8')
  const section = text.indexOf('\n\n## Output Contract\n')
  assert.ok(section >= 0, 'Missing rendered output contract')
  assert.equal(text.split('\n').filter((line) => line.startsWith('- path: ')).join(''), '- path: ' + path,
    'Wrong canonical provider result locator')
  assert.equal(digest(prompt), commit.input_parts.prompt, 'Changed canonical rendered provider prompt')
  checkRendering(text.slice(0, section), template, { rules, briefs,
    checks: checks.map(({ summary }) => summary), previous: previous?.points })
  step.points = publicPoints(bundle)
  return row.value
}

function publicPoints(bundle) {
  // Preserve rejected coordinates that cannot be displayed as exact JavaScript numbers.
  const text = bundle.toString('utf8').replace(/"(?:[^"\\]|\\.)*"|-?\d+/g, (token) =>
    token.startsWith('"') || Number.isSafeInteger(Number(token)) ? token : JSON.stringify(token))
  return JSON.parse(text).points.map(({ s, h }) => ({ s, h }))
}

function promptRules(sourceText) {
  const constraints = sourceText.slice(sourceText.indexOf('(defun constraints '), sourceText.indexOf('(defproc inspect_three '))
  return [...constraints.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([string]) => JSON.parse(string)).join('')
}

function checkRendering(text, template, fills) {
  const [prefix, ...parts] = template.split(/\{([a-z]+)\}/)
  assert.ok(text.startsWith(prefix), 'Wrong rendered template')
  let remaining = text.slice(prefix.length)
  for (let index = 0; index < parts.length; index += 2) {
    const [name, tail] = parts.slice(index, index + 2)
    const end = tail ? remaining.indexOf(tail) : remaining.length
    assert.ok(end >= 0, 'Wrong rendered placeholder')
    const rendered = remaining.slice(0, end)
    const fill = fills[name]
    if (typeof fill === 'string') assert.equal(rendered, fill, 'Wrong rendered ' + name)
    else {
      assert.equal(rendered, rendered.trim(), 'Extra bytes around rendered ' + name)
      assert.deepEqual(JSON.parse(rendered), fill, 'Wrong rendered ' + name)
    }
    remaining = remaining.slice(end + tail.length)
  }
  assert.equal(remaining, '', 'Extra rendered content')
}

async function formedEvidence(read, reader, original, previous, job, round, sourceText) {
  const dependencies = previous.joinDependencies
  const designed = reader.designer(round, dependencies)
  const proposal = await submitted(read, designed, reader.prompts[round],
    promptRules(sourceText), job.briefs, previous.checks, previous.proposals.at(-1))
  const formed = await reader.command('form', round, {
    round, stock: original.asset, previous: previous.asset, checks: previous.checks, proposal,
  }, [...dependencies, designed.row.identity])
  const { stations, reason } = form(proposal.points)
  formed.step.points = designed.step.points
  const value = formed.row.value
  if (!stations) {
    assert.deepEqual(value, { variant: 'REJECTED', reason })
    formed.step.reason = reason
    return { reason }
  }
  const built = await builtEvidence(read, value, formed, previous, original, job, round, stations)
  return { ...built, stations, points: designed.step.points,
    forms: [...previous.forms, value], proposals: [...previous.proposals, proposal],
    dependencies: [...dependencies, designed.row.identity, formed.row.identity] }
}

async function builtEvidence(read, value, formed, previous, original, job, round, stations) {
  const { asset, stations: ref } = value
  const { glb } = asset
  const points = formed.step.points
  const lineage = assetLineage(job, round, original.asset.glb.sha, sha256(JSON.stringify(points)))
  assert.deepEqual(value, { variant: 'BUILT', asset: { ...lineage, glb }, stations: ref })
  const bytes = await evidence(read, round, 'vent.glb', glb)
  assert.ok(bytes.equals(await buildVent(stations)), 'Shaped export is not reproducible')
  assert.equal(dirname(ref.path), dirname(glb.path), 'Substituted stations attempt')
  const stationsBytes = await evidence(read, round, 'stations.json', ref)
  const record = { ...lineage, glb_sha: glb.sha, previous_glb: previous.asset.glb,
    check_shas: previous.checks.map(({ measurement }) => measurement.sha), points, stations }
  assert.ok(stationsBytes.equals(Buffer.from(JSON.stringify(record))), 'Changed stations record')
  await localBundle(read, glb, formed.commit)
  formed.step.artifactDigest = glb.sha
  return { asset, bytes }
}

function publicMeasurement({ passed, reason, metrics }) {
  const { validation, storedTriangles, instancedTriangles } = metrics
  const { errors, warnings, codes } = validation
  const measurements = {}
  for (const key of ['reason', 'studs', 'contact', 'firstContact', 'earlierUncertain', 'contactWitness', 'dimensions',
    'tube', 'poses', 'issues', 'revisionChanges']) {
    if (Object.hasOwn(metrics, key)) measurements[key] = metrics[key]
  }
  return { passed, reason, metrics: { validation: { errors, warnings, codes }, storedTriangles, instancedTriangles,
    ...measurements } }
}

async function inspectOne(read, reader, job, current, stock, role) {
  const { asset, forms, proposals } = current
  const { round, briefs_sha, recipe_sha, stock_sha, proposal_sha, glb } = asset
  const { row, commit, step } = await reader.command('inspect', round,
    { role, asset, stock: stock.asset, forms, proposals }, current.dependencies, role)
  const index = roles.indexOf(role)
  const result = role === 'motion'
    ? await motion(current.bytes, job.briefs[0], current.stations ? { stock: stock.bytes, stations: current.stations } : null)
    : await fit(current.bytes, job.briefs[index])
  const identity = { role, round, briefs_sha, recipe_sha, stock_sha, proposal_sha, glb_sha: glb.sha }
  const { measurement } = row.value
  assert.deepEqual(row.value, { ...identity, measurement, summary: summarize(role, result) }, 'Wrong inspector result')
  const bytes = await evidence(read, join(round, role), 'measurement.json', measurement)
  assert.ok(bytes.equals(Buffer.from(JSON.stringify({ ...identity, glb, result }))), 'Changed remeasured inspection')
  await localBundle(read, measurement, commit)
  step.artifactDigest = measurement.sha
  return { observed: publicMeasurement(result), check: row.value, identity: row.identity }
}

async function inspect(read, reader, job, current, stock) {
  const { asset, points } = current
  const checked = await Promise.all(roles.map((role) => inspectOne(read, reader, job, current, stock, role)))
  const checks = checked.map(({ check }) => check)
  assert.equal(new Set(checks.map(({ measurement }) => measurement.sha)).size, roles.length, 'Repeated measurement')
  const dependencies = [...current.dependencies, ...checked.map(({ identity }) => identity)]
  const { row } = await reader.command('attest', asset.round, { asset, checks }, dependencies)
  assert.equal(row.value, true, 'Unattested round')
  const [east, west, motion] = checked.map(({ observed }) => observed)
  const publicRound = { round: asset.round, sha: asset.glb.sha, points, east, west, motion }
  return { ...current, checks, publicRound, joinDependencies: [...dependencies, row.identity] }
}

function nextDecision(current) {
  const [east, west, motion] = current.checks.map(({ summary }) => summary)
  const results = [east, west, motion]
  if (results.every(({ passed }) => passed)) {
    assert.ok([east, west].every(({ minimum_lower_mm }) => minimum_lower_mm[0] >= 3))
    assert.equal(motion.lifts_mm.length, 6)
    return 'ask'
  }
  if (results.some(({ reason }) => reason === 'failed-premise')) return 'failed-premise'
  if (!motion.passed) return 'motion-failed'
  if ([east, west].some(({ passed, reason }) => !passed && reason !== 'violation')) return 'unresolved-clearance'
  for (const fit of [east, west]) {
    if (fit.passed) assert.ok(fit.minimum_lower_mm[0] >= 3)
    else assert.ok(fit.mounts.some(({ upper_mm }) => upper_mm < 3), 'Missing measured violation')
  }
  return current.asset.round === 'revision' ? 'revision-exhausted' : 'change'
}

async function history(read, reader, authority) {
  const { launch: { job }, sourceText } = authority
  const original = await stockEvidence(reader, read, job)
  const checked = []
  let current = original
  for (const round of rounds) {
    if (round !== 'stock') current = await formedEvidence(read, reader, original, current, job, round, sourceText)
    if (current.reason) return { checked, reason: current.reason }
    current = await inspect(read, reader, job, current, original)
    checked.push(current)
    const reason = nextDecision(current)
    if (reason !== 'change') return { checked, reason }
  }
  assert.fail('Unexpected round beyond revision')
}

async function finalDecision(root, read, trace, reader, { reason, checked }) {
  if (reason !== 'ask') {
    assert.deepEqual(trace.run.workflow_outputs, { decision: 'hold', released_sha: '', reason })
    return { paused: null, request: null }
  }
  const record = await checkRequest(root, trace)
  const before = await json(read, 'suspended.json')
  await checkSuspension(root, before, trace, record)
  const reply = await checkSettlement(root, trace, record)
  await checkedInterrupted(root, trace, record)
  const selected = checked.at(-1)
  const allowed = record.answer_contract.allowed.map((answer) => JSON.stringify(answer)).join(' | ')
  const contract = '\n\n## Answer Contract\n' + allowed + '\n'
  assert.ok(record.question.endsWith(contract), 'Changed rendered answer contract')
  checkRendering(record.question.slice(0, -contract.length), reader.prompts.release, {
    sha: selected.asset.glb.sha, checks: selected.checks.map(({ summary }) => summary),
  })
  const role = reply.host_reply.origin === 'host' ? 'recording-operator' : null
  const { commit } = reader.host(selected.asset.round, selected.joinDependencies.slice(0, -1), role)
  assert.deepEqual(commit, reply)
  const { variant, value } = reply.value
  const decision = value === 'RELEASE' ? 'release' : 'hold'
  const reasons = { release: 'approved', hold: 'operator-hold', CANCELLED: 'cancelled', EXPIRED: 'expired' }
  assert.deepEqual(trace.run.workflow_outputs, { decision, reason: reasons[variant] ?? reasons[decision],
    released_sha: decision === 'release' ? selected.asset.glb.sha : '' })
  const refs = [selected.asset.glb, ...selected.checks.map(({ measurement }) => measurement)]
  assert.deepEqual(record.show.map(({ path, sha256 }) => ({ path, sha: sha256.slice(7) })), refs)
  return { paused: before, request: { requestDigest: record.request_id, questionDigest: record.question_digest,
    shownHashes: record.show.map(({ sha256 }) => sha256), deadline: record.deadline, variant, value: value ?? null, role } }
}

async function checkSuspension(root, before, trace, record) {
  assert.equal(before.report.run.status, 'suspended')
  assert.deepEqual(await snapshot(root, before.report), before, 'Changed suspension snapshot')
  const rows = await readMemo(root, before.report)
  const last = rows.at(-1)
  assert.deepEqual(last, { record: 'suspended', identity: record.identity, attempt: record.attempt,
    request_id: record.request_id })
  assert.deepEqual(before.report.run.pending_host_input, record)
  const after = await checkRetained(root, before, trace)
  assert.equal(after.commits.length, before.commits.length + 1, 'Unexpected work after suspension')
}

const tokenFields = ['input', 'output', 'cache_read', 'cache_write']
const amount = (value) => Number.isFinite(value) && value >= 0

function priceRows(rows, table, highest = false) {
  let result = 0
  for (const { model, tokens } of rows) {
    const rates = Object.hasOwn(table.models, model) ? table.models[model] : null
    if (!rates) return null
    const tier = highest ? rates.long_context ?? rates : rates
    result += tokenFields.reduce((cost, key) => cost + tokens[key] * tier[key] / table.tokens_per_unit, 0)
  }
  return result
}

function checkedMeter(usage) {
  assert.equal(usage.requested_model, policy.model, 'Changed metered model')
  if (usage.status === 'unknown') return
  assert.equal(usage.status, 'reported', 'Unknown provider meter status')
  assert.ok(typeof usage.complete === 'boolean' && Array.isArray(usage.rows), 'Invalid reported usage')
  assert.ok(usage.reported_cost_usd === null || amount(usage.reported_cost_usd), 'Invalid reported cost')
  for (const { model, tokens } of usage.rows) {
    assert.ok(model === null || model === policy.model, 'Unexpected metered model')
    assert.deepEqual(Object.keys(tokens).sort(), [...tokenFields].sort())
    assert.ok(Object.values(tokens).every((count) => Number.isSafeInteger(count) && count >= 0), 'Invalid provider tokens')
  }
}

function pricedAttempt(usage, table) {
  if (usage) checkedMeter(usage)
  if (usage?.status !== 'reported') return { unknown: true, missing: usage === null,
    model: usage?.requested_model, rows: null, cost: null, dispatch: null }
  const upper = usage.reason === 'includes_session_history'
  const ordinary = priceRows(usage.rows, table)
  const reported = usage.reported_cost_usd ?? 0
  const cost = usage.rows.length ? ordinary : reported
  const exact = cost !== null && (usage.rows.length > 0 || reported === 0)
  const upperPrice = priceRows(usage.rows, table, true)
  const dispatch = upperPrice === null || (!usage.complete && !upper) ? null : Math.max(reported, upperPrice)
  return { unknown: false, rows: usage.rows, cost, dispatch, upper,
    partial: !exact || (!usage.complete && !upper), model: usage.requested_model }
}

function usageSummary(attempts) {
  const known = attempts.filter(({ unknown }) => !unknown)
  const rows = known.flatMap(({ rows }) => rows)
  const costs = known.map(({ cost }) => cost).filter((cost) => cost !== null)
  const unknown = attempts.length - known.length
  const tokens = known.length ? Object.fromEntries(tokenFields.map((field) =>
    [field, rows.reduce((sum, row) => sum + row.tokens[field], 0)])) : null
  const served = [...new Set(rows.map(({ model }) => model).filter(Boolean))].sort()
  const requested = [...new Set(attempts.map(({ model }) => model).filter(Boolean))].sort()
  return { tokens, cost_usd: costs.length ? costs.reduce((sum, value) => sum + value, 0) : null,
    attempts: attempts.length, unknown_attempts: unknown, partial: unknown > 0 || known.some(({ partial }) => partial),
    upper_bound: known.some(({ upper }) => upper), models: { served, requested } }
}

function checkUsage(actual, expected) {
  const { cost_usd: displayedCost, ...actualFields } = actual
  const { cost_usd: calculatedCost, ...expectedFields } = expected
  assert.deepEqual(actualFields, expectedFields, 'Report usage disagrees with metered attempts')
  if (calculatedCost === null) assert.equal(displayedCost, null)
  else assert.ok(amount(displayedCost) && Math.abs(displayedCost - calculatedCost) <= calculatedCost * 1e-12,
    'Wrong displayed price')
}

async function readAttempt(read, attempt, table) {
  let usage = null
  if (attempt.sha !== null) {
    const bytes = await read(attempt.usagePath)
    assert.equal(sha256(bytes), attempt.sha, 'Changed metering bytes')
    usage = JSON.parse(bytes)
  }
  return pricedAttempt(usage, table)
}

function verifiedCost(summary) {
  return summary.partial || summary.upper_bound ? null : summary.cost_usd
}

function providerHistory(before, after) {
  const providers = after.steps.filter(({ kind }) => kind === 'provider')
  if (before) {
    const prior = before.steps.filter(({ kind }) => kind === 'provider')
    assert.deepEqual(providers, prior, 'Changed retained designer report')
  }
  return providers
}

async function verifiedUsage(read, trace, completed, paused, steps, launch) {
  const { path, sha, date, revision, source } = launch.tools.orc.price
  const bytes = await readFile(path)
  assert.equal(sha256(bytes), sha, 'Changed priced-token table')
  const table = JSON.parse(bytes)
  assert.deepEqual({ source, date }, { source: table.source, date: table.date })
  const providers = providerHistory(paused?.report, trace)
  const attempts = await Promise.all(completed.attempts.map(async (row) =>
    ({ ...row, meter: await readAttempt(read, row, table) })))
  assert.ok(attempts.length <= 2, 'Unexpected additional provider attempt')
  checkDispatch(attempts, Number(launch.flags.at(-1)))
  const retained = []
  for (const [index, provider] of providers.entries()) {
    const metered = attempts.filter(({ identity }) => identity === provider.identity)
    assert.deepEqual(metered.map(({ attempt }) => attempt),
      Array.from({ length: provider.attempt }, (_, index) => index + 1), 'Missing provider attempts')
    const summary = usageSummary(metered.map(({ meter }) => meter))
    checkUsage(provider.usage, summary)
    if (paused) {
      const details = { attempt: provider.attempt, resultDigest: provider.result_digest, costUsd: verifiedCost(summary) }
      retained.push({ round: steps.filter(({ kind }) => kind === 'provider')[index].round,
        before: details, after: { ...details } })
    }
  }
  const summary = usageSummary(attempts.map(({ meter }) => meter))
  const priceTable = { source, date, revision, sha }
  checkTotalUsage(trace, paused, summary, priceTable)
  return { retained, usage: publicUsage(attempts, summary, launch.mode, priceTable, Number(launch.flags.at(-1))) }
}

function checkDispatch(attempts, cap) {
  assert.ok(attempts.length === 0 || cap > 0, 'Provider started on a zero cap')
  if (attempts.length === 2) {
    const prior = attempts[0].meter.dispatch
    assert.ok(prior !== null && prior < cap, 'Provider started after cap refusal')
  }
}

function checkTotalUsage(trace, paused, summary, { source, date }) {
  if (!summary.attempts) {
    assert.equal(trace.run.usage, undefined)
    return
  }
  const { price_table, ...actual } = trace.run.usage
  assert.deepEqual(price_table, { source, date })
  checkUsage(actual, summary)
  if (paused) assert.deepEqual(paused.report.run.usage, trace.run.usage, 'Changed run usage after suspension')
}

function publicUsage(attempts, summary, mode, priceTable, cap) {
  const amounts = attempts.map(({ meter }) => meter.dispatch)
  return { synthetic: mode === 'stand-in', requestedModel: policy.model, effort: policy.effort,
    timeoutSec: policy.timeout_sec, priceTable, attempts: summary.attempts,
    unknownAttempts: summary.unknown_attempts, missingAttempts: attempts.filter(({ meter }) => meter.missing).length,
    partial: summary.partial, upperBound: summary.upper_bound,
    tokens: summary.tokens, costUsd: verifiedCost(summary), dispatchCapUsd: cap,
    dispatchCostUsd: amounts.includes(null) ? null : amounts.reduce((sum, amount) => sum + amount, 0) }
}

export async function verifyShared(root) {
  const { trace, launch } = await checkedReport(root)
  assert.equal(trace.run.status, 'completed', 'Expected a completed shared run')
  const read = (path) => readRecording(root, path)
  const checked = await authority(read, trace, launch)
  const completed = await snapshot(root, trace)
  assert.deepEqual(completed, await json(read, 'completed.json'), 'Changed completed snapshot')
  const memo = await readMemo(root, trace)
  assert.deepEqual(memo.at(-1), { record: 'terminal', outcome: 'completed', value: trace.run.workflow_outputs })
  const reader = effectReader(root, read, trace, memo, checked)
  const work = await history(read, reader, checked)
  const { request, paused } = await finalDecision(root, read, trace, reader, work)
  const steps = reader.finished()
  const { sourceText } = checked
  const { retained, usage } = await verifiedUsage(read, trace, completed, paused, steps, launch)
  const { decision, reason, released_sha } = trace.run.workflow_outputs
  const receipt = {
    version: 1, mode: launch.mode, runId: launch.runId, briefs: launch.job.briefs,
    source: sourceText, programDigest: launch.programDigest,
    hashes: { briefs: launch.job.briefs_sha, source: launch.pins.sourceSha, recipe: launch.job.recipe_sha,
      manifest: launch.pins.manifestSha, providers: launch.pins.providersSha, node: launch.pins.node.digest },
    rounds: work.checked.map(({ publicRound }) => publicRound), steps, request, retained, usage, decision, reason,
    releasedSha: released_sha || null,
  }
  const assets = Object.fromEntries(work.checked.map(({ publicRound, bytes }) =>
    [publicRound.sha, bytes.toString('base64')]))
  return { receipt, assets }
}
