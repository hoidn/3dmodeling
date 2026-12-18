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
  const [, licenses] = html.match(/<template id="doorway-licenses">([^<]+)<\/template>/) ?? []
  const sources = await Promise.all(['three/LICENSE', 'gltf-validator/LICENSE', 'gltf-validator/NOTICES']
    .map((name) => readFile(new URL('../node_modules/' + name, import.meta.url), 'utf8')))
  const licenseText = licenses?.replaceAll('&lt;', '<').replaceAll('&amp;', '&')
  for (const source of sources) assert.ok(licenseText?.includes(source), 'Missing complete inline license or notices')
  const [, json] = html.match(/<script id="doorway-data" type="application\/json">([^<]+)<\/script>/)
  const data = JSON.parse(json)
  assert.equal(Object.hasOwn(data, 'receipt'), false)
  const { cases, assets } = data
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
  const receipt = { label: '</script>' }
  await packageViewer(proof, output, receipt)
  const [, recorded] = (await readFile(output, 'utf8'))
    .match(/<script id="doorway-data" type="application\/json">([^<]+)<\/script>/)
  assert.deepEqual(JSON.parse(recorded).receipt, receipt)
  const first = manifest.cases[0]
  await writeFile(join(proof, first.directory, first.report.exports.collision.file), 'Replaced mesh')
  await assert.rejects(packageViewer(proof, output), /Mesh differs from its report/)
})
