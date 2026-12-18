import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { checkedDirectory, readPrivate, recipe, root, sha256 } from './artifacts.js'
import { validateBrief } from './brief.js'
import { isWorkshopStage, packageWorkshop } from './package.js'
import { record, resume } from './record.js'

const parent = 'runs/vent'
const examples = ['twin', 'clear', 'narrow'].map((name) => 'examples/vent/' + name + '.json')
const runName = /^workshop-[a-f0-9-]{36}-([a-f0-9]{64})$/
const memberName = (index) => String(index + 1).padStart(2, '0')

async function createBatch(paths, binding) {
  const briefs = await Promise.all(paths.map(async (path) =>
    validateBrief(JSON.parse(await readFile(path, 'utf8')))))
  const members = briefs.map((brief, index) => ({ directory: memberName(index), brief }))
  const batch = JSON.stringify({ version: 1, binding, members })
  await checkedDirectory(parent, true)
  const directory = join(parent, 'workshop-' + randomUUID() + '-' + sha256(batch))
  await mkdir(directory, { mode: 0o700 })
  await writeFile(join(directory, 'batch.json'), batch, { flag: 'wx', mode: 0o600 })
  return directory
}

function batchDirectory(path) {
  const directory = relative(root, resolve(path))
  assert.equal(directory, join(parent, basename(directory)), 'Expected a vent workshop under runs/vent')
  assert.match(basename(directory), runName, 'Invalid vent workshop root')
  return directory
}

async function readBatch(directory, binding) {
  const raw = await readPrivate(join(directory, 'batch.json'))
  assert.equal(sha256(raw), basename(directory).match(runName)[1], 'Changed workshop membership or bindings')
  const { version, binding: saved, members } = JSON.parse(raw)
  assert.equal(version, 1)
  assert.deepEqual(saved, binding, 'Changed workshop source or tool bindings')
  assert.ok([1, 3].includes(members.length), 'Unexpected workshop size')
  const folders = members.map(({ directory: name, brief }, index) => {
    assert.equal(name, memberName(index))
    assert.deepEqual(brief, validateBrief(brief))
    return name
  })
  return { members, folders }
}

async function existingMembers(directory, folders) {
  const present = new Set()
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    if (['batch.json', 'index.html'].includes(entry.name) && entry.isFile()) continue
    // Resume verifies the original members after an interrupted publication.
    if (await isWorkshopStage(directory, entry)) continue
    assert.ok(folders.includes(entry.name) && entry.isDirectory(), 'Unexpected workshop member ' + entry.name)
    present.add(entry.name)
  }
  if (entries.some(({ name }) => name === 'index.html')) {
    assert.equal(present.size, folders.length, 'Published workshop has a missing member')
  }
  assert.deepEqual(folders.slice(0, present.size).filter((name) => present.has(name)),
    folders.slice(0, present.size), 'Workshop members must form a launch prefix')
  return present
}

async function confirmMembers(directory, members, present, binding) {
  for (const { directory: name, brief } of members) {
    if (!present.has(name)) continue
    const path = join(directory, name)
    const launch = JSON.parse(await readPrivate(join(path, 'launch.json')))
    const { job, runId, programDigest, root: checkout, ...saved } = launch
    assert.deepEqual(saved, binding, 'Changed or ambiguous workshop member bindings')
    assert.equal(checkout, root)
    assert.equal(job.directory, path)
    assert.deepEqual(job.brief, brief, 'Workshop member brief disagrees with batch')
  }
}

async function run(args) {
  assert.equal(process.cwd(), root, 'Run the vent workshop from the checkout root')
  const [flag, path] = args
  assert.ok(!args.length || (args.length === 2 && ['--brief', '--resume'].includes(flag)),
    'Usage: npm run showcase -- [--brief FILE | --resume BATCH]')
  const binding = await recipe()
  const directory = flag === '--resume' ? batchDirectory(path) : await createBatch(path ? [path] : examples, binding)
  console.log(directory)
  const { members, folders } = await readBatch(directory, binding)
  const present = await existingMembers(directory, folders)
  await confirmMembers(directory, members, present, binding)
  for (const { directory: name, brief } of members) {
    const member = join(directory, name)
    if (present.has(name)) await resume(member)
    else await record(member, brief)
  }
  const output = join(directory, 'index.html')
  await packageWorkshop(folders.map((name) => join(directory, name)), output)
  console.log(output)
}

await run(process.argv.slice(2))
