import { build } from 'esbuild'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verify } from './verify.js'

const source = (path) => new URL(path, import.meta.url)
const viewer = (path) => source('../../viewer/vent/' + path)
const licenses = ['three/LICENSE', 'gltf-validator/LICENSE', 'gltf-validator/NOTICES']

export async function packageWorkshop(directories, output) {
  const assets = {}
  const receipts = []
  for (const directory of directories) {
    const verified = await verify(directory)
    receipts.push(verified.receipt)
    Object.assign(assets, verified.assets)
  }
  const [template, css, notices, bundle] = await Promise.all([
    readFile(viewer('index.html'), 'utf8'),
    readFile(viewer('style.css'), 'utf8'),
    Promise.all(licenses.map(async (path) => path + '\n' + await readFile(source('../../node_modules/' + path), 'utf8'))),
    build({
      entryPoints: [fileURLToPath(viewer('main.js'))],
      bundle: true,
      minify: true,
      write: false,
      target: 'es2022',
      legalComments: 'none',
      format: 'iife',
    }),
  ])
  const data = JSON.stringify({ receipts, assets }).replaceAll('<', '\\u003c')
  const licenseText = notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const html = template
    .replace('<!-- styles -->', () => '<style>' + css + '</style>')
    .replace('<!-- data -->', () => '<script id="vent-data" type="application/json">' + data + '</script>')
    .replace('<!-- viewer -->', () => '<template id="vent-licenses">' + licenseText + '</template>\n<script>' +
      bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>')

  const stage = await mkdtemp(join(dirname(output), '.workshop-'))
  try {
    const staged = join(stage, 'index.html')
    await writeFile(staged, html)
    await rename(staged, output)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
