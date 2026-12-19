import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readPrivate, root, sha256, source } from './artifacts.js'
import { buildVent } from './build.js'
import { fit } from './fit.js'
import { motion } from './motion.js'
import { checkCommitted, checkedLaunch, readCommits, report } from './record.js'
import { route } from './route.js'

const roles = ['fit', 'motion']
const inspectors = { fit, motion }
const entry = 'workflow:vent::build'
const activation = '[a-f0-9]{64}'
const repairScope = ` / then / then / #1=procedure:vent::evaluate_stock\\[${activation}\\]` +
  ` / else / else / then / then / #1=procedure:vent::seek_route\\[${activation}\\]`
const revisionScope = repairScope + ` / then / then / #1=procedure:vent::revise\\[${activation}\\]`

function identityPattern(phase, role) {
  if (role) {
    const scope = phase === 'stock' ? ' / then / checks' : revisionScope + ' / then / rechecks'
    return new RegExp(`^${entry}${scope}=procedure:vent::inspect_pair\\[${activation}\\]` +
      ` / par-map:role\\[${roles.indexOf(role)}\\] / #1$`)
  }
  const scope = { stock: ' / stock', repair: repairScope + ' / plan', revision: revisionScope + ' / asset' }
  return new RegExp('^' + entry + scope[phase] + '$')
}

function location(locator, text, boundary) {
  const match = /^(.*):([1-9][0-9]*):([1-9][0-9]*)$/.exec(locator)
  assert.ok(match, 'Missing command source position')
  assert.ok(match[1] === join(root, source) || match[1] === source, 'Wrong command source file')
  const line = Number(match[2])
  const column = Number(match[3])
  const form = '(command-result ' + boundary + ' '
  const offset = text.indexOf(form)
  assert.ok(offset >= 0 && text.indexOf(form, offset + form.length) < 0, 'Ambiguous command source form')
  const previous = text.slice(0, offset).split('\n')
  assert.equal(line, previous.length, 'Wrong command source line')
  assert.equal(column, previous.at(-1).length + 1, 'Wrong command source column')
  return { line, column }
}

export function timing(row, first) {
  const startMs = Date.parse(row.started_at) - first
  const endMs = Date.parse(row.completed_at) - first
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return { startMs: null, endMs: null }
  return { startMs, endMs }
}

function inputDigests({ job, stock, asset, plan, checks }) {
  const inputFit = plan?.fit_sha ?? asset?.fit_sha ?? checks?.find(({ role }) => role === 'fit')?.measurement.sha
  return {
    brief: job.brief_sha, stock: stock?.glb.sha ?? null, glb: asset?.glb.sha ?? null,
    fit: inputFit || null, route: (plan?.evidence.sha ?? asset?.route_sha) || null,
  }
}

async function readCommands(directory, launch, trace, text) {
  const rows = trace.steps
  assert.equal(new Set(rows.map(({ identity }) => identity)).size, rows.length, 'Duplicate command identity')
  const steps = new Map()
  const commits = await readCommits(directory, trace)
  const starts = rows.map(({ started_at }) => Date.parse(started_at)).filter(Number.isFinite)
  const first = Math.min(...starts)

  async function command(boundary, phase, expected, value, role = null) {
    const workspace = role ? join(directory, phase, role) : root
    const row = rows.find(({ call }) => call?.command === boundary &&
      (Object.hasOwn(call, 'workspace') ? call.workspace : root) === workspace)
    assert.ok(row && !steps.has(row), 'Missing or repeated ' + [phase, boundary, role].join(' '))
    assert.match(row.identity, identityPattern(phase, role), 'Wrong command identity')
    assert.equal(row.effect_class, 'command')
    assert.deepEqual(row.value, value, 'Command disagrees with returned history')
    const coordinates = location(row.call.source, text, boundary)
    const { input, artifact, artifactDigest } = await checkCommitted(directory, launch.runId, row, commits)
    assert.deepEqual(input, { job: launch.job, ...expected }, 'Wrong command inputs')
    steps.set(row, {
      boundary, phase, role, ...coordinates, attempt: row.attempt, resultDigest: row.result_digest,
      artifactDigest, inputDigests: inputDigests(input), passed: role ? value.passed : null,
      reason: role ? value.reason : null, ...timing(row, first),
    })
    return artifact
  }

  return {
    command,
    completedSteps() {
      assert.equal(steps.size, rows.length, 'Unexpected command steps')
      return rows.map((row) => steps.get(row))
    },
  }
}

function lineage(job, stock_sha, fit_sha = '', route_sha = '') {
  return { brief_sha: job.brief_sha, recipe_sha: job.recipe_sha, stock_sha, fit_sha, route_sha }
}

function reproduces(artifact, recomputed, label) {
  assert.ok(artifact.equals(recomputed), 'Remeasured ' + label + ' disagrees with recorded bytes')
}

async function inspect(command, job, phase, input, results, assetBytes, revision) {
  assert.deepEqual(results.map(({ role }) => role), roles, 'Wrong inspection pair')
  const { asset } = input
  const chain = lineage(job, asset.stock_sha, asset.fit_sha, asset.route_sha)
  const evidence = { sha: asset.glb.sha }
  for (const [index, role] of roles.entries()) {
    const check = results[index]
    const artifact = await command('inspect', phase, { ...input, role }, check, role)
    const { passed, reason, metrics } = await inspectors[role](assetBytes, job.brief, revision)
    const measurement = { passed, reason, metrics }
    reproduces(artifact, Buffer.from(JSON.stringify(measurement)), phase + ' ' + (role === 'fit' ? 'Fit' : 'Motion'))
    assert.deepEqual(check, { role, ...chain, glb_sha: asset.glb.sha, passed, reason, measurement: check.measurement },
      'Wrong inspection lineage or verdict')
    evidence[role] = measurement
  }
  return evidence
}

async function stockEvidence(command, job, { stock, checks }) {
  const asset = await command('export_stock', 'stock', {}, stock)
  assert.deepEqual(stock, { glb: stock.glb, ...lineage(job, stock.glb.sha) }, 'Wrong stock lineage')
  reproduces(asset, await buildVent(), 'stock export')
  const input = { stock, asset: stock, checks: [], plans: [] }
  return { bytes: asset, public: await inspect(command, job, 'stock', input, checks, asset) }
}

function stockHold({ fit, motion }) {
  if (fit.passed && motion.passed) return null
  if (fit.reason === 'failed-premise') return 'failed-premise'
  if (!motion.passed) return 'stock-quality'
  if (fit.reason !== 'violation') return 'unresolved-clearance'
  assert.ok(fit.metrics.studs.some(({ upper }) => upper < 3), 'No measured stock violation')
  return null
}

async function repairEvidence(command, job, history) {
  const { stock, checks, plans } = history
  assert.equal(plans.length, 1, 'Missing or repeated route')
  const [plan] = plans
  const artifact = await command('repair', 'repair', { stock, checks }, plan)
  const lineage = { brief_sha: job.brief_sha, stock_sha: stock.glb.sha, fit_sha: checks[0].measurement.sha }
  const derived = route(job.brief)
  assert.deepEqual(plan, { ...lineage, found: derived.found, evidence: plan.evidence }, 'Wrong route lineage or verdict')
  reproduces(artifact, Buffer.from(JSON.stringify({ ...lineage, route: derived })), 'route')
  const { found, settings, explored, stations, margin } = derived
  return { found, settings, explored, stations, margin }
}

async function revisionEvidence(command, job, history, stockBytes, stations) {
  const { stock, checks, plans, revisions, rechecks } = history
  assert.equal(revisions.length, 1, 'Missing or repeated revision')
  const [asset] = revisions
  const [plan] = plans
  const bytes = await command('export_revision', 'revision', { stock, checks, plan }, asset)
  assert.deepEqual(asset, { glb: asset.glb, ...lineage(job, plan.stock_sha, plan.fit_sha, plan.evidence.sha) },
    'Wrong revision lineage')
  reproduces(bytes, await buildVent(stations), 'revision export')
  const input = { stock, asset, checks, plans }
  return { bytes, public: await inspect(command, job, 'revision', input, rechecks, bytes, { stock: stockBytes, stations }) }
}

function decision(history, reason, selectedSha = '') {
  assert.equal(history.decision, selectedSha ? 'release' : 'hold', 'Wrong recorded decision')
  assert.equal(history.reason, reason, 'Wrong recorded reason')
  assert.equal(history.released_sha, selectedSha, 'Wrong released digest')
}

function checkDecision(history, stock, route, revision, hold) {
  if (stock.fit.passed && stock.motion.passed) return decision(history, 'stock-pass', stock.sha)
  if (hold) return decision(history, hold)
  if (!route.found) return decision(history, 'route-exhausted')
  if (revision.fit.passed && revision.motion.passed) return decision(history, 'revision-pass', revision.sha)
  return decision(history, 'revision-failed')
}

export async function verify(directory) {
  const trace = await report(directory)
  assert.equal(trace.run.status, 'completed', 'Expected completed vent run')
  const launch = await checkedLaunch(directory, trace)
  const sourceBytes = await readPrivate(source)
  assert.equal(sha256(sourceBytes), launch.sourceSha, 'Changed source')
  const text = sourceBytes.toString('utf8')
  const { job, runId, programDigest, sourceSha, manifestSha, tools } = launch
  const { command, completedSteps } = await readCommands(directory, launch, trace, text)
  const history = trace.run.workflow_outputs
  const original = await stockEvidence(command, job, history)
  const stock = original.public
  const hold = stockHold(stock)
  const needsRoute = !hold && !stock.fit.passed
  if (!needsRoute) assert.deepEqual(history.plans, [], 'Unexpected route history')
  const route = needsRoute ? await repairEvidence(command, job, history) : null
  if (!route?.found) {
    assert.deepEqual(history.revisions, [], 'Unexpected revision history')
    assert.deepEqual(history.rechecks, [], 'Unexpected recheck history')
  }
  const revised = route?.found ? await revisionEvidence(command, job, history, original.bytes, route.stations) : null
  const revision = revised?.public ?? null
  checkDecision(history, stock, route, revision, hold)
  const receipt = {
    version: 1, runId, brief: job.brief, source: text, programDigest,
    tools: { versions: tools.versions, files: tools.files },
    hashes: { brief: job.brief_sha, source: sourceSha, manifest: manifestSha, recipe: job.recipe_sha },
    steps: completedSteps(), stock, revision, route, decision: history.decision, reason: history.reason,
    releasedSha: history.released_sha || null,
  }
  const assets = { [stock.sha]: original.bytes.toString('base64') }
  if (revised) assets[revision.sha] = revised.bytes.toString('base64')
  return { receipt, assets }
}
