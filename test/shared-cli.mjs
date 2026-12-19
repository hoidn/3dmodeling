import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, constants, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { prepare } from '../src/shared/workspace.js'
import { sha256 } from '../src/vent/artifacts.js'

const exec = promisify(execFile)
const stub = `#!${process.execPath}
const assert = require('node:assert/strict')
const fs = require('node:fs')
const home = process.env.HOME
const path = process.env.ORCHESTRATOR_OUTPUT_BUNDLE_PATH
const argv = process.argv.slice(1)
const stdin = fs.readFileSync(0, 'utf8')
const log = home + '/starts.jsonl'
const index = fs.readFileSync(log, 'utf8').split('\\n').length - 1
fs.appendFileSync(log, JSON.stringify({argv, stdin, path, mode: 'stand-in', usage: 'synthetic'}) + '\\n')
assert.deepEqual(argv, [__filename, 'exec', '--json', '--model', 'gpt-6-luna',
  '--config', 'model_reasoning_effort=high', '--dangerously-bypass-approvals-and-sandbox'])
const reply = JSON.parse(fs.readFileSync(home + '/sequence.json'))[index]
assert.notEqual(reply, undefined, 'unexpected designer call')
if (reply.__fault === 'transport') process.exit(42)
if (reply.__fault === 'closure') fs.appendFileSync('workflows/shared/tool.mjs', '\\n// changed after provider start\\n')
const result = reply.__fault === 'closure' ? reply.proposal : reply
fs.writeFileSync(path, JSON.stringify(result), {flag: 'wx', mode: 0o600})
const usage = {input_tokens: 100, cached_input_tokens: 20, cache_write_input_tokens: 0,
  output_tokens: 50, reasoning_output_tokens: 10}
console.log(JSON.stringify({type: 'thread.started', thread_id: require('node:crypto').randomUUID()}))
console.log(JSON.stringify({type: 'turn.started'}))
console.log(JSON.stringify({type: 'item.completed', item: {id: 'item_0', type: 'agent_message', text: 'stand-in'}}))
console.log(JSON.stringify({type: 'turn.completed', usage}))
`

async function executable(name, path) {
  for (const dir of name.includes('/') ? ['.'] : path.split(delimiter)) {
    const file = resolve(dir, name)
    try {
      await access(file, constants.X_OK)
      return file // Preserve a Python virtual environment's interpreter symlink.
    } catch (error) {
      if (!['ENOENT', 'EACCES'].includes(error.code)) throw error
    }
  }
  throw new Error('Executable unavailable on PATH — ' + name)
}

export async function fixture(sequence) {
  assert.equal(process.version, 'v20.19.4')
  const { ORCHESTRATOR_CLI, ORCHESTRATOR_PYTHON, PATH } = process.env
  const python = !ORCHESTRATOR_CLI && ORCHESTRATOR_PYTHON
  assert.ok((ORCHESTRATOR_CLI || python || '').startsWith('/'), 'Select ORC by absolute path')
  const program = await executable(ORCHESTRATOR_CLI || python, PATH)
  const home = await mkdtemp(join(await realpath(tmpdir()), 'shared-stub-'))
  const bin = join(home, 'bin')
  const codex = join(bin, 'codex')
  await mkdir(bin, { mode: 0o700 })
  await symlink(process.execPath, join(bin, 'node'))
  await writeFile(codex, stub, { flag: 'wx', mode: 0o700 })
  await writeFile(join(home, 'sequence.json'), JSON.stringify(sequence), { mode: 0o600 })
  await writeFile(join(home, 'starts.jsonl'), '', { mode: 0o600 })
  const env = { HOME: home, PATH: bin, LANG: 'C.UTF-8',
    [python ? 'ORCHESTRATOR_PYTHON' : 'ORCHESTRATOR_CLI']: program }
  const { root, job, state } = await prepare()
  async function cli(args) {
    assert.equal(env.PATH, bin)
    assert.equal(await realpath(await executable('codex', bin)), codex)
    assert.equal(await readFile(codex, 'utf8'), stub, 'Unexpected provider executable')
    try {
      const { stdout, stderr } = await exec(program, python ? ['-m', 'orchestrator', ...args] : args,
        { cwd: root, env, timeout: 120000, maxBuffer: 8 * 1024 * 1024 })
      return { code: 0, stdout, stderr }
    } catch (error) {
      if (!Number.isInteger(error.code)) throw error
      return { code: error.code, stdout: error.stdout, stderr: error.stderr }
    }
  }
  const starts = async () => (await readFile(join(home, 'starts.jsonl'), 'utf8')).split('\n').filter(Boolean).map(JSON.parse)
  return { root, job, state, env, cli, starts, stubDigest: sha256(stub) }
}
