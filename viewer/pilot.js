import { readWall } from '../src/local-glb.js'
import { capsule, checkPaths, probeSpec } from '../src/paths.js'
import { decode } from './structure.js'

export function exampleWalls(cases, assets, { id, doorCenter, wallProbeX, wallZ, wallThickness }) {
  const sealed = cases.find(({ fixture, variant }) => fixture === id && variant === 'sealed')
  const clean = cases.find(({ fixture, variant }) => fixture === id && variant === 'clean')
  const source = (entry, kind, label) => ({
    file: new File([decode(assets[entry.assets[kind]])], entry.report.exports[kind].file),
    kind: 'example',
    label,
  })
  return {
    spec: probeSpec(doorCenter, wallProbeX, wallZ, wallThickness),
    sources: {
      environment: source(sealed, 'environment', 'Visible example'),
      collision: source(sealed, 'collision', 'Sealed example · Injected fault'),
    },
    repaired: source(clean, 'collision', 'Repaired example'),
  }
}

export function readProbeInputs(fields) {
  const values = fields.map(([, input]) => {
    const value = input.valueAsNumber
    if (!Number.isFinite(value)) throw new Error(input.labels[0].textContent.trim() + ' needs a number in metres.')
    return value
  })
  return probeSpec(...values)
}

export async function checkWalls(sources, spec, previous) {
  const kinds = [['environment', 'Visible wall GLB'], ['collision', 'Collision GLB']]
  const walls = Object.fromEntries(await Promise.all(kinds.map(async ([kind, title]) => {
    if (previous?.sources[kind] === sources[kind]) return [kind, previous.walls[kind]]
    const { file } = sources[kind]
    try {
      return [kind, await readWall(file)]
    } catch (error) {
      const detail = error.name === 'NotReadableError' || error.name === 'NotFoundError'
        ? 'Select the file again or export a new copy.'
        : error.message
      throw new Error(title + ' (' + file.name + ') · ' + detail)
    }
  })))
  const { reference, ...coordinates } = spec
  const report = {
    coordinates,
    capsule,
    tolerances: { contactMeters: capsule.contactToleranceMeters, wallContactMeters: reference.toleranceMeters },
    ...checkPaths(walls.environment.triangles, walls.collision.triangles, spec),
  }
  for (const [kind] of kinds) {
    const { name, sha256 } = walls[kind]
    report.exports[kind].source = { kind: sources[kind].kind, label: sources[kind].label, name, sha256 }
  }
  return { sources, walls, report }
}

export function pathDiagnostic(path) {
  if (!path.diagnostic) return ''
  if (path.probe === 'wall' && path.observedPass) return 'Missing wall along this path'
  if (path.probe === 'wall' && path.firstContact) {
    return path.diagnostic + '. Expected Z ' + path.expectedContactZ.toFixed(3) +
      ' m, measured ' + path.firstContact[2].toFixed(3) + ' m.'
  }
  return path.diagnostic
}

export function pilotSelection(visible, collision) {
  const passed = visible.passed && collision.passed
  let title = passed ? 'The wall holds.' : 'Wall check failed.'
  if (collision.probe === 'door') {
    if (passed) title = 'The doorway works.'
    else if (visible.passed) title = 'Looks open. Walk blocked.'
    else if (collision.passed) title = 'The visible doorway is blocked.'
    else title = 'Both exports block the doorway.'
  }
  const details = [[visible, 'Visible mesh'], [collision, 'Collision mesh']]
    .filter(([path]) => !path.passed)
    .map(([path, name]) => name + ' · ' + pathDiagnostic(path))
  return { title, details: details.join(' · ') }
}
