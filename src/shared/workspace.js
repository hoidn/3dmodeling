import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { readPrivate, root, sha256 } from '../vent/artifacts.js'
import { roofs } from './arm.js'

export const manifest = 'workflows/shared/commands.json'
export const source = 'workflows/shared/shared.orc'
export const providers = 'workflows/shared/providers.json'
export const script = 'workflows/shared/tool.mjs'
export const rounds = ['stock', 'first', 'revision']
export const roles = ['east', 'west', 'motion']

// These are the runtime imports under the two frozen dependency directories.
const runtimeFiles = [
  'node_modules/gltf-validator/package.json',
  'node_modules/gltf-validator/index.js',
  'node_modules/gltf-validator/gltf_validator.dart.js',
  'node_modules/three/package.json',
  'node_modules/three/build/three.core.js',
  'node_modules/three/build/three.module.js',
  'node_modules/three/examples/jsm/exporters/GLTFExporter.js',
  'node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js',
  'node_modules/three/examples/jsm/loaders/GLTFLoader.js',
  'node_modules/three/examples/jsm/utils/BufferGeometryUtils.js',
  'node_modules/three/examples/jsm/utils/SkeletonUtils.js',
]

function closureFiles(commands) {
  const { shared_closure } = JSON.parse(commands)
  return shared_closure.flatMap((path) => {
    if (!path.startsWith('node_modules/')) return [path]
    const files = runtimeFiles.filter((file) => file.startsWith(path + '/'))
    assert.ok(files.length, 'Missing staging list for ' + path)
    return files
  }).sort()
}

export async function recipe(read = readPrivate) {
  const commands = await read(manifest)
  const files = {}
  for (const path of closureFiles(commands)) files[path] = sha256(await read(path))
  const path = await realpath(process.execPath)
  const node = { path, digest: sha256(await readFile(path)), version: process.version }
  return { manifestSha: sha256(commands), node, files }
}

export async function makeJob(directory = root, read = readPrivate) {
  const briefs = roofs()
  return { briefs, briefs_sha: sha256(JSON.stringify(briefs)),
    recipe_sha: sha256(JSON.stringify(await recipe(read))), script: join(directory, script) }
}

async function workflowFiles() {
  const present = await Promise.all([source, providers].map(async (path) => {
    try {
      await lstat(join(root, path))
      return true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  }))
  assert.equal(present[0], present[1], 'Shared workflow and provider manifest must be staged together')
  return present[0] ? [source, providers] : []
}

export async function prepare({ live = false } = {}) {
  const temp = await realpath(tmpdir())
  const location = relative(root, temp)
  assert.ok(location === '..' || location.startsWith('../'), 'Shared workspace must be outside the checkout')
  const paths = [...closureFiles(await readPrivate(manifest)), ...await workflowFiles()]
  const directory = await mkdtemp(join(temp, 'shared-crank-'))
  try {
    for (const path of paths) {
      const target = join(directory, path)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, await readPrivate(path), { flag: 'wx', mode: 0o600 })
    }
    const state = join(directory, 'state')
    await mkdir(state, { mode: 0o700 })
    for (const round of rounds) {
      for (const role of roles) {
        await mkdir(join(directory, 'artifacts', round, role), { recursive: true, mode: 0o700 })
      }
    }
    if (live) execFileSync('git', ['init', '--quiet', '--template='], {
      cwd: directory, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    })
    const job = await makeJob(directory, (path) => readFile(join(directory, path)))
    return { root: directory, job, state }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
