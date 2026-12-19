import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { checkedDirectory, readPrivate, root, sha256 } from '../../src/vent/artifacts.js'
import { buildVent } from '../../src/vent/build.js'
import { fit } from '../../src/vent/fit.js'
import { motion } from '../../src/vent/motion.js'
import { form, summarize } from '../../src/shared/arm.js'
import { makeJob, roles, rounds } from '../../src/shared/workspace.js'

function runtimePath(locator) {
  assert.ok(typeof locator === 'string' && !locator.split('/').includes('..') && !locator.includes('\\'),
    'Invalid runtime path')
  const path = relative(root, resolve(root, locator))
  assert.ok(path.startsWith('state/'), 'Invalid runtime path')
  return path
}

assert.equal(process.argv.length, 4, 'Expected a command and typed input document')
const [, script, command, document] = process.argv
const input = JSON.parse(await readPrivate(runtimePath(document)))
const target = runtimePath(process.env.ORCHESTRATOR_OUTPUT_BUNDLE_PATH)
const targetDirectory = await checkedDirectory(dirname(target))
const { job, stock, previous, checks, role, asset, forms, proposals, round, proposal } = input
assert.deepEqual(job, await makeJob(), 'Job mismatch')
assert.equal(script, job.script, 'Unexpected command script')

function commandDirectory() {
  if (command !== 'inspect') return root
  assert.ok(rounds.includes(asset.round) && roles.includes(role), 'Unknown inspection round or role')
  return checkedDirectory(join('artifacts', asset.round, role))
}

assert.equal(process.cwd(), await commandDirectory(), 'Unexpected command workspace')

function lineage(round, stock_sha, proposal_sha = '') {
  return { round, briefs_sha: job.briefs_sha, recipe_sha: job.recipe_sha, stock_sha, proposal_sha }
}

function assetLineage(asset) {
  return lineage(asset.round, asset.stock_sha, asset.proposal_sha)
}

function nextRound(previous) {
  assert.ok(previous.round === 'stock' || previous.round === 'first', 'No next round')
  return rounds[rounds.indexOf(previous.round) + 1]
}

async function attempt(slot) {
  const parent = await checkedDirectory(join('artifacts', slot))
  return relative(root, await mkdtemp(join(parent, 'attempt-')))
}

async function put(directory, name, bytes) {
  const path = join(directory, name)
  await writeFile(join(root, path), bytes, { flag: 'wx', mode: 0o600 })
  return { path, sha: sha256(bytes) }
}

async function readEvidence(slot, name, ref) {
  const directory = basename(dirname(ref.path))
  assert.match(directory, /^attempt-[A-Za-z0-9]{6}$/, 'Invalid evidence attempt')
  assert.equal(ref.path, join('artifacts', slot, directory, name), 'Unexpected evidence path')
  const bytes = await readPrivate(ref.path)
  assert.equal(sha256(bytes), ref.sha, 'Evidence digest mismatch: ' + ref.path)
  return bytes
}

async function stockBytes() {
  assert.deepEqual(stock, { ...lineage('stock', stock.glb.sha), glb: stock.glb }, 'Stock identity mismatch')
  const bytes = await readEvidence('stock', 'vent.glb', stock.glb)
  const saved = JSON.parse(await readPrivate(join(dirname(stock.glb.path), 'bundle.json')))
  assert.deepEqual(stock, saved, 'Saved stock mismatch')
  return bytes
}

function checkIdentity(role, asset) {
  return { role, ...assetLineage(asset), glb_sha: asset.glb.sha }
}

async function priorDigests(previous, checks) {
  assert.equal(checks.length, roles.length, 'Incomplete checks')
  return Promise.all(roles.map(async (role, index) => {
    const check = checks[index]
    const { measurement } = check
    const record = JSON.parse(await readEvidence(join(previous.round, role), 'measurement.json', measurement))
    const identity = checkIdentity(role, previous)
    const summary = summarize(role, record.result)
    assert.deepEqual(record, { ...identity, glb: previous.glb, result: record.result }, 'Measurement lineage mismatch')
    assert.deepEqual(check, { ...identity, measurement, summary }, 'Check evidence mismatch')
    return measurement.sha
  }))
}

function formedProposal(proposal) {
  assert.deepEqual(proposal, { points: proposal.points }, 'Unexpected proposal fields')
  const { stations, reason } = form(proposal.points)
  if (!stations) return { reason }
  const points = proposal.points.map(({ s, h }) => ({ s, h }))
  return { stations, points, proposal_sha: sha256(JSON.stringify(points)) }
}

function shapeRecord(asset, previous, check_shas, { points, stations }) {
  return { ...assetLineage(asset), glb_sha: asset.glb.sha,
    previous_glb: previous.glb, check_shas, points, stations }
}

async function checkedForm(asset, previous, submission) {
  const round = nextRound(previous)
  assert.deepEqual(asset, { ...lineage(round, stock.glb.sha, asset.proposal_sha), glb: asset.glb },
    'Form asset identity mismatch')
  const bytes = await readEvidence(round, 'vent.glb', asset.glb)
  const directory = dirname(asset.glb.path)
  const built = JSON.parse(await readPrivate(join(directory, 'bundle.json')))
  assert.deepEqual(built, { variant: 'BUILT', asset, stations: built.stations }, 'Saved form mismatch')
  assert.equal(built.stations.path, join(directory, 'stations.json'), 'Unexpected stations path')
  const record = JSON.parse(await readEvidence(round, 'stations.json', built.stations))
  const formed = formedProposal(submission ?? { points: record.points })
  assert.equal(formed.proposal_sha, asset.proposal_sha, 'Proposal digest mismatch')
  assert.equal(record.check_shas.length, roles.length, 'Incomplete prior evidence hashes')
  for (const digest of record.check_shas) assert.match(digest, /^[a-f0-9]{64}$/)
  assert.deepEqual(record, shapeRecord(asset, previous, record.check_shas, formed), 'Bound stations mismatch')
  return { bytes, stations: formed.stations, built }
}

async function exportStock() {
  const directory = await attempt('stock')
  const glb = await put(directory, 'vent.glb', await buildVent())
  return { directory, result: { ...lineage('stock', glb.sha), glb } }
}

async function exportForm() {
  assert.equal(round, nextRound(previous), 'Unexpected form round')
  await stockBytes()
  if (round === 'first') assert.deepEqual(previous, stock, 'Previous stock mismatch')
  else await checkedForm(previous, stock)
  const check_shas = await priorDigests(previous, checks)
  const formed = formedProposal(proposal)
  if (!formed.stations) return { result: { variant: 'REJECTED', reason: formed.reason } }
  const directory = await attempt(round)
  const glb = await put(directory, 'vent.glb', await buildVent(formed.stations))
  const asset = { ...lineage(round, stock.glb.sha, formed.proposal_sha), glb }
  const stations = await put(directory, 'stations.json', JSON.stringify(shapeRecord(asset, previous, check_shas, formed)))
  return { directory, result: { variant: 'BUILT', asset, stations } }
}

async function inspectAsset(original) {
  const count = rounds.indexOf(asset.round)
  assert.equal(forms.length, count, 'Unexpected form history')
  assert.equal(proposals.length, count, 'Unexpected proposal history')
  let previous = stock
  let selected = { bytes: original }
  for (const [index, built] of forms.entries()) {
    selected = await checkedForm(built.asset, previous, proposals[index])
    assert.deepEqual(built, selected.built, 'Form evidence mismatch')
    previous = built.asset
  }
  assert.deepEqual(asset, previous, 'Inspection asset mismatch')
  return selected
}

async function inspect() {
  const original = await stockBytes()
  const { bytes, stations } = await inspectAsset(original)
  const result = role === 'motion'
    ? await motion(bytes, job.briefs[0], stations ? { stock: original, stations } : null)
    : await fit(bytes, job.briefs[roles.indexOf(role)])
  const identity = checkIdentity(role, asset)
  const summary = summarize(role, result)
  const directory = await attempt(join(asset.round, role))
  const measurement = await put(directory, 'measurement.json', JSON.stringify({ ...identity, glb: asset.glb, result }))
  return { directory, result: { ...identity, measurement, summary } }
}

async function attest() {
  try {
    assert.ok(rounds.includes(asset.round), 'Unknown evidence round')
    await readEvidence(asset.round, 'vent.glb', asset.glb)
    await priorDigests(asset, checks)
    return { result: true }
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error
    return { result: false }
  }
}

const commands = { stock: exportStock, form: exportForm, inspect, attest }
assert.ok(Object.hasOwn(commands, command), 'Unknown shared command')
const { directory, result } = await commands[command]()
const bundle = JSON.stringify(result)
if (directory) await put(directory, 'bundle.json', bundle)
await writeFile(join(targetDirectory, basename(target)), bundle, { flag: 'wx', mode: 0o600 })
