import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = (path) => new URL(path, import.meta.url)

async function embedCase(proof, { fixture, variant, directory, report }, assets) {
  const hashes = await Promise.all(Object.entries(report.exports).map(async ([kind, asset]) => {
    const bytes = await readFile(join(proof, directory, asset.file))
    const hash = createHash('sha256').update(bytes).digest('hex')
    if (hash !== asset.sha256) throw new Error('Mesh differs from its report: ' + join(directory, asset.file))
    assets[hash] ??= bytes.toString('base64')
    return [kind, hash]
  }))
  return { fixture, variant, report, assets: Object.fromEntries(hashes) }
}

export async function packageViewer(proof, output, receipt) {
  const licensePaths = ['three/LICENSE', 'gltf-validator/LICENSE', 'gltf-validator/NOTICES']
  const [manifest, template, css, licenses, bundle] = await Promise.all([
    readFile(join(proof, 'build-report.json'), 'utf8').then(JSON.parse),
    readFile(source('../viewer/index.html'), 'utf8'),
    readFile(source('../viewer/style.css'), 'utf8'),
    Promise.all(licensePaths.map(async (path) =>
      path + '\n' + await readFile(source('../node_modules/' + path), 'utf8'))),
    build({
      entryPoints: [fileURLToPath(source('../viewer/main.js'))],
      bundle: true,
      minify: true,
      write: false,
      target: 'es2022',
      legalComments: 'none',
      format: 'iife',
    }),
  ])
  const assets = {}
  const cases = await Promise.all(manifest.cases.map((entry) => embedCase(proof, entry, assets)))
  const data = JSON.stringify({ cases, assets: Object.fromEntries(Object.entries(assets).sort()), receipt })
    .replaceAll('<', '\\u003c')
  const licenseText = licenses.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const html = template
    .replace('<!-- styles -->', () => '<style>' + css + '</style>')
    .replace('<!-- data -->', () => '<script id="doorway-data" type="application/json">' + data + '</script>')
    .replace('<!-- viewer -->', () => '<template id="doorway-licenses">' + licenseText + '</template>\n<script>' +
      bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>')

  const stage = await mkdtemp(join(dirname(output), '.viewer-'))
  try {
    await writeFile(join(stage, 'index.html'), html)
    await rename(join(stage, 'index.html'), output)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
