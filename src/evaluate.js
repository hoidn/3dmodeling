import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Box3, LoadingManager } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import validator from 'gltf-validator'
import { capsule, routes, worldGeometry } from './paths.js'

const minimumReduction = 0.8

function measurement(label, expectedMeters, measuredMeters, errorMeters, extra, tolerance) {
  const passed = errorMeters !== null && errorMeters <= tolerance
  const diagnostic = measuredMeters === null ? 'Missing ' + label + ' witness' :
    passed ? null : label + ' exceeds dimension tolerance'
  return { expectedMeters, measuredMeters, errorMeters, passed, diagnostic, ...extra }
}

function dimensions(witnesses, { jambX, spanMeters, toleranceMeters }) {
  const jambs = ['left', 'right'].map((side, i) => {
    const patches = [0, 1].map((row) => `wall-jamb-${side}-${row}`)
    const missing = patches.filter((name) => witnesses.get(name)?.isEmpty() !== false)
    if (missing.length) {
      return measurement(`${side} jamb (${missing.join(', ')})`, jambX[i], null, null,
        { side, xRange: null }, toleranceMeters)
    }
    const [lower, upper] = patches.map((name) => witnesses.get(name))
    const xRange = [Math.min(lower.min.x, upper.min.x), Math.max(lower.max.x, upper.max.x)]
    const midpoint = (xRange[0] + xRange[1]) / 2
    const error = Math.max(...xRange.map((x) => Math.abs(x - jambX[i])))
    return measurement(side + ' jamb', jambX[i], midpoint, error, { side, xRange }, toleranceMeters)
  })

  const bounds = witnesses.get('return-end')
  const yEndpoints = !bounds || bounds.isEmpty() ? null : [bounds.min.y, bounds.max.y]
  const height = yEndpoints ? yEndpoints[1] - yEndpoints[0] : null
  const error = height === null ? null : Math.abs(height - spanMeters)
  const span = measurement('return span', spanMeters, height, error, { yEndpoints }, toleranceMeters)
  return { passed: jambs.every((jamb) => jamb.passed) && span.passed, toleranceMeters, jambs, span }
}

async function inspect(directory, name, spec) {
  const file = name + '.glb'
  const asset = { file, sha256: null, triangles: null, wallTriangles: null,
    validation: { passed: false, diagnostics: [] } }
  let geometry
  try {
    const bytes = new Uint8Array(await readFile(join(directory, file)))
    asset.sha256 = createHash('sha256').update(bytes).digest('hex')
    if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'glTF') throw new Error('Invalid GLB header')
    const result = await validator.validateBytes(bytes, { uri: file })
    asset.validation.diagnostics = result.issues.messages
    if (result.issues.numErrors === 0) {
      const manager = new LoadingManager().setURLModifier(() => {
        throw new Error('Expected a self-contained GLB')
      })
      const { scene, parser } = await new GLTFLoader(manager).parseAsync(bytes.buffer, '')
      const counts = storedTriangles(parser.json)
      if (name !== 'dense') geometry = worldGeometry(scene)
      Object.assign(asset, counts)
      asset.validation.passed = true
    }
  } catch (error) {
    asset.validation.diagnostics.push({ message: error.message })
  }

  if (name !== 'dense') {
    asset.dimensions = dimensions(geometry?.witnesses ?? new Map(), spec.reference)
    asset.routes = routes(geometry?.triangles, spec)
  }
  return asset
}

function storedTriangles({ meshes = [], accessors = [], nodes = [] }) {
  const wallMeshes = new Set(nodes.filter((node) => node.name?.startsWith('wall-')).map((node) => node.mesh))
  let triangles = 0
  let wallTriangles = 0
  for (const [index, mesh] of meshes.entries()) {
    for (const primitive of mesh.primitives) {
      if ((primitive.mode ?? 4) !== 4) throw new Error('Expected GLB triangle primitives')
      const count = accessors[primitive.indices ?? primitive.attributes.POSITION].count / 3
      triangles += count
      if (wallMeshes.has(index)) wallTriangles += count
    }
  }
  return { triangles, wallTriangles }
}

export async function evaluate(directory, spec) {
  const [dense, environment, collision] = await Promise.all(
    ['dense', 'environment', 'collision'].map((name) => inspect(directory, name, spec)))
  const paths = [...environment.routes, ...collision.routes]
  const doorOpen = paths.filter(({ probe }) => probe === 'door').every(({ passed }) => passed)
  const wallSolid = paths.filter(({ probe }) => probe === 'wall').every(({ passed }) => passed)
  const dimensionsPassed = environment.dimensions.passed && collision.dimensions.passed
  const fraction = dense.triangles > 0 && environment.triangles !== null ?
    (dense.triangles - environment.triangles) / dense.triangles : null
  const reduction = { fraction, minimum: minimumReduction, passed: fraction !== null && fraction >= minimumReduction }
  const valid = [dense, environment, collision].every(({ validation }) => validation.passed)
  return { fixture: spec.id, passed: valid && doorOpen && wallSolid && dimensionsPassed && reduction.passed,
    doorOpen, wallSolid, dimensionsPassed, reduction, capsule: structuredClone(capsule),
    exports: { dense, environment, collision } }
}
