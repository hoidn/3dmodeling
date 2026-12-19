import { build } from 'esbuild'
import { lstat, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verify } from './verify.js'

const source = (path) => new URL(path, import.meta.url)
const viewer = (path) => source('../../viewer/vent/' + path)
const stagePrefix = '.workshop-'
const licenses = ['three/LICENSE', 'gltf-validator/LICENSE', 'gltf-validator/NOTICES']

export async function isWorkshopStage(directory, entry) {
  if (!entry.isDirectory() || !entry.name.startsWith(stagePrefix)) return false
  if (!/^[A-Za-z0-9]{6}$/.test(entry.name.slice(stagePrefix.length))) return false
  const path = join(directory, entry.name)
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) return false
  const files = await readdir(path, { withFileTypes: true })
  return files.every((file) => file.name === 'index.html' && file.isFile())
}

export async function packageWorkshop(directories, output) {
  const assets = {}
  const receipts = []
  for (const directory of directories) {
    const verified = await verify(directory)
    receipts.push(verified.receipt)
    Object.assign(assets, verified.assets)
  }
  await packageRecording({ receipts, assets }, output, viewer, 'vent-data', 'vent-licenses', stagePrefix)
}

export async function packageRecording(verified, output, viewer, dataId, licenseId, prefix) {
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
  const data = JSON.stringify(verified).replaceAll('<', '\\u003c')
  const licenseText = notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const html = template
    .replace('<!-- styles -->', () => '<style>' + css + '</style>')
    .replace('<!-- data -->', () => '<script id="' + dataId + '" type="application/json">' + data + '</script>')
    .replace('<!-- viewer -->', () => '<template id="' + licenseId + '">' + licenseText + '</template>\n<script>' +
      bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>')

  const stage = await mkdtemp(join(dirname(output), prefix))
  try {
    const staged = join(stage, 'index.html')
    await writeFile(staged, html)
    await rename(staged, output)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
