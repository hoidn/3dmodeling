// Loaded only by the staged test command.
import assert from 'node:assert/strict'
import { access, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const target = process.env.ORCHESTRATOR_OUTPUT_BUNDLE_PATH
const root = fileURLToPath(new URL('../..', import.meta.url))
const bundle = JSON.parse(await readFile(target))
if (bundle.role === 'motion' && bundle.round === 'first' && basename(dirname(target)) === 'attempt-1') {
  const memo = target.split('/effects/')[0] + '/memo.jsonl'
  const until = Date.now() + 30000
  while (true) {
    const rows = (await readFile(memo, 'utf8')).split('\n').slice(0, -1).map(JSON.parse)
    const siblings = rows.filter((row) => row.record === 'committed' && row.value?.round === 'first' &&
      ['east', 'west'].includes(row.value?.role))
    if (siblings.length === 2) break
    assert.ok(Date.now() < until, 'Shaped-batch siblings did not commit')
    await delay(50)
  }
  await writeFile(join(root, 'fault-ready'), '', { flag: 'wx' })
  while (true) {
    try {
      await access(join(root, 'fault-observed'))
      break
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      assert.ok(Date.now() < until, 'No pre-failure report observed')
      await delay(50)
    }
  }
  delete bundle.measurement
  await writeFile(target, JSON.stringify(bundle))
}
