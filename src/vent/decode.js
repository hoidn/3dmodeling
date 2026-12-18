import { validateBytes } from 'gltf-validator'
import { LoadingManager } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { list, readVentGLB, reference } from './glb.js'

const parents = {
  Vent: null, Shaft: 'Vent', Frame: 'Vent', BearingL: 'Vent', BearingR: 'Vent',
  Axle: 'Shaft', Sash: 'Shaft', Glass: 'Shaft', Rail: 'Shaft', Hub: 'Shaft', Arm: 'Shaft', Grip: 'Shaft',
}
const translations = { BearingL: [-0.57, 0, 0], BearingR: [0.57, 0, 0], Glass: [0, 0.03, -0.385] }
const zero = [0, 0, 0]
const identity = [0, 0, 0, 1]
const unit = [1, 1, 1]
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i])
const failure = (code, details) => ({ code, details })
const group = (name) => name === 'Vent' || name === 'Shaft'

function unsupported(document, handles, extensions) {
  if (extensions || ['images', 'textures', 'skins', 'cameras'].some((key) => document[key]?.length)) return true
  if (handles.some(({ entry }) => {
    const stride = document.bufferViews[entry.bufferView]?.byteStride
    return entry.sparse !== undefined || (stride !== undefined &&
      (stride !== 12 || entry.type !== 'VEC3' || entry.componentType !== 5126))
  })) return true
  if (document.nodes?.some(({ skin, camera, weights }) =>
    skin !== undefined || camera !== undefined || weights !== undefined)) return true
  return document.meshes?.some(({ weights, primitives }) => weights !== undefined || primitives?.some((primitive) =>
    (primitive.mode ?? 4) !== 4 || primitive.targets !== undefined ||
    Object.keys(primitive.attributes).some((key) => !['POSITION', 'NORMAL', 'COLOR_0'].includes(key))))
}

function hierarchy(document) {
  const nodes = list(document.nodes, 'nodes')
  const scenes = list(document.scenes, 'scenes')
  const scene = scenes.length ? reference(scenes, document.scene ?? 0, 'scene') : {}
  const roots = list(scene.nodes, 'scene roots')
  const entries = new Map()
  const visited = new Set()
  const pending = roots.map((index) => ({ index, parent: null }))
  let repeated = false
  while (pending.length) {
    const { index, parent } = pending.pop()
    const node = reference(nodes, index, 'node')
    if (visited.has(index)) {
      repeated = true
      continue
    }
    visited.add(index)
    entries.set(index, { node, parent })
    for (const child of list(node.children, 'children')) pending.push({ index: child, parent: node.name })
  }
  const names = new Map(Array.from(entries, ([index, { node }]) => [node.name, index]))
  const missing = Object.entries(parents).filter(([name, parent]) => entries.get(names.get(name))?.parent !== parent)
  const valid = scenes.length === 1 && roots.length === 1 && !repeated && visited.size === nodes.length &&
    names.size === Object.keys(parents).length && names.size === nodes.length && missing.length === 0
  return { entries, names, valid, missing }
}

function triangleCount(primitive, handles) {
  const { mode = 4, indices, attributes } = primitive
  if (![4, 5, 6].includes(mode)) return 0
  const { count } = reference(handles, indices ?? attributes.POSITION, 'triangle accessor').entry
  return mode === 4 ? Math.floor(count / 3) : Math.max(0, count - 2)
}

function census(document, handles, entries) {
  const meshes = list(document.meshes, 'meshes')
  const counts = meshes.map(({ primitives }) =>
    list(primitives, 'primitives').reduce((sum, primitive) => sum + triangleCount(primitive, handles), 0))
  let instancedTriangles = 0
  const used = new Set()
  let valid = true
  for (const { node } of entries.values()) {
    if (node.mesh !== undefined) {
      const primitives = reference(meshes, node.mesh, 'mesh').primitives
      instancedTriangles += counts[node.mesh]
      if (used.has(node.mesh) || group(node.name) || primitives.length !== 1 || primitives[0].indices === undefined) valid = false
      used.add(node.mesh)
    } else if (!group(node.name)) valid = false
  }
  return {
    valid: valid && used.size === meshes.length,
    storedTriangles: counts.reduce((sum, count) => sum + count, 0),
    instancedTriangles,
  }
}

function keys(accessor, type, length) {
  if (!accessor || accessor.entry.type !== type || accessor.entry.count !== 3 ||
      accessor.entry.componentType !== 5126 || accessor.entry.normalized) return []
  return Array.from({ length: length * 3 }, (_, i) => accessor.get(Math.floor(i / length), i % length))
}

function prescribedAnimation(document, handles, shaft) {
  const animations = list(document.animations, 'animations')
  if (animations.length !== 1) return false
  const { channels, samplers } = animations[0]
  if (list(channels, 'channels').length !== 1 || list(samplers, 'samplers').length !== 1) return false
  const [{ sampler, target }] = channels
  const [{ input, output, interpolation = 'LINEAR' }] = samplers
  if (sampler !== 0 || target?.node !== shaft || target?.path !== 'rotation' || interpolation !== 'LINEAR') return false
  const opened = [Math.fround(Math.sin(Math.PI / 12)), 0, 0, Math.fround(Math.cos(Math.PI / 12))]
  return same(keys(handles[input], 'SCALAR', 1), [0, 1, 2]) &&
    same(keys(handles[output], 'VEC4', 4), [...identity, ...opened, ...identity])
}

function transforms(names, document) {
  for (const [name, index] of names) {
    const { translation = zero, rotation = identity, scale = unit, matrix } = document.nodes[index]
    if (matrix !== undefined || !same(translation, translations[name] ?? zero) ||
        !same(rotation, identity) || !same(scale, unit)) {
      return failure(name === 'Shaft' || name === 'Vent' ? 'pivot' : 'transform', name)
    }
  }
  return null
}

function rawPremise({ document, handles, extensions }, graph, counts) {
  if (unsupported(document, handles, extensions)) return failure('unsupported-format', 'Expected embedded rigid triangles')
  if (!graph.valid) return failure('missing-witness', graph.missing.length ?
    graph.missing.map(([name]) => name).join(', ') : 'Expected one complete and uniquely named hierarchy')
  if (!counts.valid) return failure('primitive-census', 'Expected one indexed primitive per part and no unused or shared meshes')
  const transform = transforms(graph.names, document)
  if (transform) return transform
  if (!prescribedAnimation(document, handles, graph.names.get('Shaft'))) {
    return failure('animation', 'Expected one linear +X rotation with keys at 0, 1 and 2 seconds')
  }
  return null
}

function renderable(node) {
  return node.isMesh || node.isLine || node.isPoints
}

function matchesIndexedPrimitive(node, association, entry) {
  return node.isMesh && association?.primitives === 0 && entry?.node.mesh === association?.meshes && node.geometry.index
}

function admittedParts(scene, associations, graph, counts) {
  const parts = {}
  const primitives = new Set()
  let instancedTriangles = 0
  let valid = true
  scene.traverse((node) => {
    if (node === scene) return
    const association = associations.get(node)
    const entry = graph.entries.get(association?.nodes)
    if (entry) {
      const parent = node.parent === scene ? null : node.parent.name
      if (node.name !== entry.node.name || parent !== entry.parent || Object.hasOwn(parts, node.name)) valid = false
      parts[node.name] = node
    }
    if (!renderable(node)) return
    const key = association && association.meshes + ':' + association.primitives
    if (!matchesIndexedPrimitive(node, association, entry) || primitives.has(key)) valid = false
    primitives.add(key)
    instancedTriangles += (node.geometry.index?.count ?? 0) / 3
  })
  if (Object.keys(parts).length !== graph.entries.size || instancedTriangles !== counts.instancedTriangles ||
      primitives.size !== Object.keys(parts).filter((name) => !group(name)).length) valid = false
  return valid ? parts : null
}

export async function decodeVent(bytes) {
  const input = readVentGLB(bytes)
  const snapshot = new Uint8Array(bytes)
  const { document, handles } = input
  const graph = hierarchy(document)
  const counts = census(document, handles, graph.entries)
  const { issues } = await validateBytes(snapshot, {
    format: 'glb', maxIssues: 0, writeTimestamp: false,
    // Enum typos otherwise warn and can silently change what the loader displays.
    severityOverrides: { VALUE_NOT_IN_LIST: 0 },
  })
  const validation = {
    errors: issues.numErrors, warnings: issues.numWarnings,
    codes: [...new Set(issues.messages.filter(({ severity }) => severity <= 1).map(({ code }) => code))].sort(),
  }
  const premise = rawPremise(input, graph, counts)
  const { storedTriangles, instancedTriangles } = counts
  const result = { document, validation, premise, storedTriangles, instancedTriangles, scene: null, clip: null, parts: {} }
  if (premise || validation.errors) return result

  const manager = new LoadingManager().setURLModifier(() => { throw new Error('External vent GLB resources are forbidden') })
  const { scene, animations, parser } = await new GLTFLoader(manager).parseAsync(snapshot.buffer, '')
  const parts = admittedParts(scene, parser.associations, graph, counts)
  if (!parts) return { ...result, premise: failure('primitive-census', 'Decoded primitives differ from the raw hierarchy') }
  if (animations.length !== 1 || animations[0].tracks.length !== 1 || animations[0].tracks[0].name !== 'Shaft.quaternion') {
    return { ...result, premise: failure('animation', 'Decoded clip differs from the prescribed channel') }
  }
  scene.updateMatrixWorld(true)
  return { ...result, scene, clip: animations[0], parts }
}
