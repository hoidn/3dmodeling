import { mkdir, mkdtemp, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { evaluate } from './evaluate.js'
import { denseMesh, fixtures } from './fixture.js'
import { writeMeshes } from './glb.js'
import { simplify } from './simplify.js'

const variants = ['clean', 'sealed', 'missing']

async function publish(directory, build) {
  const destination = resolve(directory)
  const parent = dirname(destination)
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(join(parent, '.doorway-'))
  try {
    const result = await build(stage)
    // A rename publishes the completed directory and refuses to replace nonempty output.
    await rename(stage, destination)
    return result
  } catch (error) {
    await rm(stage, { recursive: true, force: true })
    throw error
  }
}

export async function buildCase(spec, variant, directory) {
  if (!variants.includes(variant)) throw new Error('Unknown doorway variant: ' + variant)
  return publish(directory, async (stage) => {
    const dense = denseMesh(spec)
    const wall = variant !== 'missing'
    const renderSource = wall ? dense : denseMesh(spec, { wall })
    const collisionSource = variant === 'sealed' ? denseMesh(spec, { seal: true }) : renderSource
    await writeMeshes(stage, {
      dense,
      environment: simplify(renderSource, 3),
      collision: simplify(collisionSource, 6),
    })
    const report = { variant, ...await evaluate(stage, spec) }
    await writeFile(join(stage, 'build-report.json'), JSON.stringify(report, null, 2) + '\n')
    return report
  })
}

function matchesControl(report, variant) {
  if (variant === 'clean') return report.passed
  const { dense, environment, collision } = report.exports
  const valid = [dense, environment, collision].every(({ validation }) => validation.passed)
  const expectedRoutes = [environment, collision].every((asset) => asset.routes.every(({ probe, observedPass }) => {
    const open = variant === 'missing' || (probe === 'door' && asset === environment)
    return observedPass === open
  }))
  return valid && expectedRoutes && !report.passed && report.reduction.passed &&
    (variant === 'sealed' ? report.wallSolid && report.dimensionsPassed :
      [environment, collision].every(({ dimensions }) => dimensions.span.passed &&
        dimensions.jambs.every(({ measuredMeters }) => measuredMeters === null)))
}

export async function buildProof(directory) {
  return publish(directory, async (stage) => {
    const cases = []
    for (const spec of fixtures) {
      let denseHash
      for (const variant of variants) {
        const path = join(spec.id, variant)
        const report = await buildCase(spec, variant, join(stage, path))
        denseHash ??= report.exports.dense.sha256
        if (!matchesControl(report, variant) || report.exports.dense.sha256 !== denseHash) {
          throw new Error('Unexpected doorway proof result for ' + path)
        }
        cases.push({ fixture: spec.id, variant, directory: path, report })
      }
    }
    const manifest = { cases }
    await writeFile(join(stage, 'build-report.json'), JSON.stringify(manifest, null, 2) + '\n')
    return manifest
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join('runs', 'doorway')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'build-'))
  try {
    await buildProof(directory)
    const { packageViewer } = await import('./package.js')
    const viewer = join(root, 'index.html')
    await packageViewer(directory, viewer)
    console.log('Open ' + viewer)
    console.log('Verified doorway proof in ' + directory)
  } catch (error) {
    await rmdir(directory).catch(() => {})
    throw error
  }
}
