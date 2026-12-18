import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const source = 'workflows/vent/vent.orc'
export const manifest = 'workflows/vent/commands.json'
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const files = {
  stock: 'vent.glb', revision: 'vent.glb', repair: 'route.json',
  'stock/fit': 'measurement.json', 'stock/motion': 'measurement.json',
  'revision/fit': 'measurement.json', 'revision/motion': 'measurement.json',
}

export function checkDirectory(directory) {
  assert.match(directory, /^runs\/(?:[\w-]+\/)*[\w-]+$/, 'Expected checkout-relative run directory')
}

// Inspect every component. realpath alone would accept a link back into the same slot.
export async function checkedDirectory(directory, create = false) {
  let path = root
  for (const part of directory.split('/')) {
    assert.ok(part && part !== '.' && part !== '..' && !part.includes('\\'), 'Invalid path component')
    path = join(path, part)
    if (create) await mkdir(path, { recursive: true, mode: 0o700 })
    assert.ok((await lstat(path)).isDirectory(), 'Expected directory, no links: ' + path)
  }
  return path
}

export async function readPrivate(path) {
  const parent = dirname(path)
  const file = join(parent === '.' ? root : await checkedDirectory(parent), basename(path))
  assert.ok((await lstat(file)).isFile(), 'Expected regular file: ' + path)
  return readFile(file)
}

export async function prepare(directory) {
  checkDirectory(directory)
  for (const slot of [...Object.keys(files), 'state']) await checkedDirectory(join(directory, slot), true)
}

export async function saveArtifact(directory, slot, bytes) {
  checkDirectory(directory)
  assert.ok(Object.hasOwn(files, slot))
  const parent = await checkedDirectory(join(directory, slot))
  const attempt = basename(await mkdtemp(join(parent, 'attempt-')))
  const path = join(directory, slot, attempt, files[slot])
  await writeFile(join(root, path), bytes, { flag: 'wx' })
  return { path, sha: sha256(bytes) }
}

export async function readArtifact(directory, slot, ref) {
  checkDirectory(directory)
  assert.ok(Object.hasOwn(files, slot), 'Unknown artifact slot')
  const attempt = basename(dirname(ref.path))
  assert.match(attempt, /^attempt-[A-Za-z0-9]{6}$/)
  assert.equal(ref.path, join(directory, slot, attempt, files[slot]), 'Unexpected artifact path')
  const bytes = await readPrivate(ref.path)
  assert.equal(sha256(bytes), ref.sha, 'Artifact digest mismatch: ' + ref.path)
  return bytes
}

export async function recipe() {
  const commands = await readPrivate(manifest)
  const closure = JSON.parse(commands).shared_closure.sort()
  const files = {}
  for (const path of closure) files[path] = sha256(await readPrivate(path))
  const versions = { node: process.version }
  for (const name of ['three', 'gltf-validator']) {
    versions[name] = JSON.parse(await readPrivate('node_modules/' + name + '/package.json')).version
  }
  const path = await realpath(process.execPath)
  const node = { path, digest: sha256(await readFile(path)) }
  const sourceSha = sha256(await readPrivate(source))
  return { sourceSha, manifestSha: sha256(commands), node, tools: { versions, files } }
}
