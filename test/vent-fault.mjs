// Loaded only from the test's private copy of the command manifest and tool.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { mutateGLB, shiftPart } from './vent-mutations.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const { job, role, plans, plan, stock } = JSON.parse(await readFile(resolve(root, process.argv.at(-1))))
const name = basename(job.directory)
const [command] = process.argv.slice(2)
const target = resolve(root, process.env.ORCHESTRATOR_OUTPUT_BUNDLE_PATH)

async function waitForFit() {
  const until = Date.now() + 30000
  while (Date.now() < until) {
    try {
      return await readFile('fit-committed')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await delay(100)
    }
  }
  throw new Error('No revised Fit commit observed')
}

async function replaceExport(asset) {
  const file = join(root, asset.glb.path)
  let bytes = await readFile(file)
  if (name === 'straight') bytes = await readFile(join(root, stock.glb.path))
  if (name === 'pivot') bytes = mutateGLB(bytes, ({ node }) => { node('Shaft').translation = [0.005, 0, 0] })
  if (name === 'quality') bytes = shiftPart(bytes, 'Rail', [0, 0.02, 0])
  if (name === 'truncated') bytes = bytes.subarray(0, -4)
  asset.glb.sha = createHash('sha256').update(bytes).digest('hex')
  if (command === 'export_stock') asset.stock_sha = asset.glb.sha
  await writeFile(file, bytes)
}

if (name === 'substitute' && command === 'export_revision') {
  await writeFile(join(root, plan.evidence.path), '{}')
}

await import('../workflows/vent/wrapped.mjs')
const result = JSON.parse(await readFile(target))
if ((command === 'export_stock' && ['pivot', 'quality', 'truncated'].includes(name)) ||
    (command === 'export_revision' && name === 'straight')) {
  await replaceExport(result)
} else if (name === 'identity' && role === 'fit') {
  result.glb_sha = '0'.repeat(64)
} else if (name === 'retry' && role === 'motion' && plans.length && basename(dirname(target)) === 'attempt-1') {
  await waitForFit()
  assert.equal(result.passed, true)
  delete result.passed
}
const ref = result.glb ?? result.measurement ?? result.evidence
const bundle = JSON.stringify(result)
await writeFile(join(root, dirname(ref.path), 'bundle.json'), bundle)
await writeFile(target, bundle)
