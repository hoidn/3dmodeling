import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildProof } from '../src/build.js'
import { packageViewer } from '../src/package.js'

test('the movable viewer embeds the report and the exact measured GLBs for every build', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'doorway-package-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const proof = join(root, 'proof')
  const manifest = await buildProof(proof)
  const output = join(root, 'index.html')
  await packageViewer(proof, output)
  const moved = join(root, 'portable.html')
  await rename(output, moved)
  const html = await readFile(moved, 'utf8')

  assert.doesNotMatch(html, /<(?:script|link)\b[^>]*(?:src|href)=/)
  assert.match(html, /<style>[\s\S]+<\/style>/)
  assert.match(html, /@license[\s\S]+MIT License/)
  const [, json] = html.match(/<script id="doorway-data" type="application\/json">([^<]+)<\/script>/)
  const { cases, assets } = JSON.parse(json)
  assert.equal(cases.length, 6)
  for (const [index, entry] of cases.entries()) {
    assert.deepEqual(entry.report, manifest.cases[index].report)
    for (const kind of ['dense', 'environment', 'collision']) {
      const bytes = Buffer.from(assets[entry.assets[kind]], 'base64')
      assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.report.exports[kind].sha256)
    }
  }
  const hashes = manifest.cases.flatMap(({ report }) => Object.values(report.exports).map(({ sha256 }) => sha256))
  assert.deepEqual(Object.keys(assets).sort(), [...new Set(hashes)].sort())
  const first = manifest.cases[0]
  await writeFile(join(proof, first.directory, first.report.exports.collision.file), 'Replaced mesh')
  await assert.rejects(packageViewer(proof, output), /Mesh differs from its report/)
})
