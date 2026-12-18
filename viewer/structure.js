import {
  BufferGeometry, DoubleSide, Group, LoadingManager, Mesh, MeshBasicMaterial, Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { dressStone } from './conservatory.js'

const loader = new GLTFLoader(new LoadingManager().setURLModifier(() => {
  throw new Error('The viewer requires self-contained GLBs')
}))

export function decode(encoded) {
  const binary = atob(encoded)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

async function parse(encoded) {
  const gltf = await loader.parseAsync(decode(encoded).buffer, '')
  gltf.scene.updateMatrixWorld(true)
  return gltf.scene
}

export function dispose(group) {
  const resources = new Set()
  group.traverse((node) => {
    if (node.geometry) resources.add(node.geometry)
    if (node.shadow) resources.add(node.shadow)
    if (!node.material) return
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    for (const material of materials) {
      resources.add(material)
      for (const value of Object.values(material)) {
        if (value?.isTexture) resources.add(value)
      }
    }
  })
  group.removeFromParent()
  for (const thing of resources) thing.dispose()
}

function* triangles(scene) {
  const meshes = []
  scene.traverse((node) => {
    if (node.isMesh) meshes.push(node)
  })
  for (const { geometry, matrixWorld } of meshes) {
    const { index, attributes } = geometry
    const position = attributes.position
    const at = (i) => new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrixWorld)
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      yield [at(i), at(i + 1), at(i + 2)]
    }
  }
}

function stitch(segments) {
  const key = ([x, z]) => Math.round(x * 1e5) + '/' + Math.round(z * 1e5)
  const junctions = new Map()
  for (const segment of segments) {
    for (const point of segment) {
      const id = key(point)
      if (!junctions.has(id)) junctions.set(id, [])
      junctions.get(id).push(segment)
    }
  }
  const remaining = new Set(segments)
  function extend(points) {
    let junction = key(points.at(-1))
    let next = junctions.get(junction).find((segment) => remaining.has(segment))
    while (next) {
      remaining.delete(next)
      const vertex = key(next[0]) === junction ? next[1] : next[0]
      points.push(vertex)
      junction = key(vertex)
      next = junctions.get(junction).find((segment) => remaining.has(segment))
    }
  }
  const lines = []
  for (const segment of remaining) {
    remaining.delete(segment)
    const line = [...segment]
    extend(line)
    line.reverse()
    extend(line)
    lines.push(line)
  }
  return lines
}

function waistSlice(scene) {
  const height = .97
  const segments = []
  for (const triangle of triangles(scene)) {
    const points = []
    for (let i = 0; i < 3; i++) {
      const a = triangle[i]
      const b = triangle[(i + 1) % 3]
      if ((a.y >= height) === (b.y >= height)) continue
      const point = a.clone().lerp(b, (height - a.y) / (b.y - a.y))
      points.push([point.x, point.z])
    }
    if (points.length === 2) segments.push(points)
  }
  return stitch(segments)
}

function colliderOverlay(scene) {
  const patches = []
  scene.traverse((node) => {
    if (!node.isMesh) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', node.geometry.attributes.position.clone())
    geometry.setIndex(node.geometry.index?.clone() ?? null)
    geometry.applyMatrix4(node.matrixWorld)
    patches.push(geometry)
  })
  const material = new MeshBasicMaterial({
    color: 0xd7361c,
    side: DoubleSide,
    transparent: true,
    opacity: .29,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    forceSinglePass: true,
    toneMapped: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 stripePosition;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nstripePosition = position;')
    shader.fragmentShader = 'varying vec3 stripePosition;\n' + shader.fragmentShader
      .replace('#include <opaque_fragment>',
        'diffuseColor.a *= mix(.28, 1., smoothstep(.64, .72, fract((stripePosition.x + stripePosition.z - .9 * stripePosition.y) * 9.)));\n' +
        '#include <opaque_fragment>')
  }
  const mesh = new Mesh(mergeGeometries(patches), material)
  for (const patch of patches) patch.dispose()
  mesh.renderOrder = 2
  mesh.visible = false
  return mesh
}

export async function loadStructure(entry, assets) {
  const [visible, collision] = await Promise.all(
    ['environment', 'collision'].map((kind) => parse(assets[entry.assets[kind]])))
  try {
    const overlay = colliderOverlay(collision)
    const group = new Group()
    group.add(dressStone(visible), overlay)
    return { group, overlay, visible: waistSlice(visible), collision: waistSlice(collision) }
  } finally {
    dispose(visible)
    dispose(collision)
  }
}

export function drawPlan(canvas, structure, layout, routes, active, location, diameter) {
  const dpr = Math.min(devicePixelRatio, 2)
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!width || !height) return
  if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr)
  if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const startZ = Math.min(...routes.map((route) => route.start[2])) - .36
  const endZ = Math.max(...routes.map((route) => route.start[2])) + .36
  const scale = Math.min((width - 38) / layout.wallWidth, (height - 29) / (endZ - startZ))
  const xPad = (width - layout.wallWidth * scale) / 2
  const zPad = (height - (endZ - startZ) * scale) / 2
  const px = (x) => xPad + x * scale
  const pz = (z) => zPad + (endZ - z) * scale

  ctx.fillStyle = '#eeefe2'
  ctx.fillRect(px(0), pz(endZ), layout.wallWidth * scale, (endZ - startZ) * scale)
  ctx.strokeStyle = '#d0d5c5'
  ctx.lineWidth = 1
  ctx.strokeRect(px(0), pz(endZ), layout.wallWidth * scale, (endZ - startZ) * scale)

  const paths = routes.filter(({ direction }) => direction === active.direction).sort((a, b) => a.start[0] - b.start[0])
  for (const [index, route] of paths.entries()) {
    const [x, , z] = route.start
    const selected = route === active
    ctx.strokeStyle = selected ? '#527b63' : '#9ca797'
    ctx.lineWidth = selected ? 1.7 : 1
    ctx.setLineDash(selected ? [2, 3.5] : [1, 4])
    ctx.beginPath()
    ctx.moveTo(px(x), pz(z))
    ctx.lineTo(px(x), pz(route.end[2]))
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = '600 10px system-ui'
    const side = index === 0 ? -1 : 1
    ctx.textAlign = side === -1 ? 'right' : 'left'
    ctx.fillStyle = selected ? '#183630' : '#53645a'
    ctx.fillText(route.probe === 'door' ? 'Door' : 'Wall', px(x) + side * (diameter / 2 * scale + 5), pz(z) + 4)
  }

  for (const [lines, color, size, dash] of [
    [structure.visible, '#23463b', 2.4, []],
    [structure.collision, '#a33d29', 1.45, [3, 3]],
  ]) {
    ctx.strokeStyle = color
    ctx.lineWidth = size
    ctx.setLineDash(dash)
    for (const line of lines) {
      ctx.beginPath()
      line.forEach(([x, z], i) => i === 0 ? ctx.moveTo(px(x), pz(z)) : ctx.lineTo(px(x), pz(z)))
      ctx.stroke()
    }
  }
  ctx.setLineDash([])
  const [x, , z] = location
  const radius = diameter / 2
  ctx.beginPath()
  ctx.arc(px(x), pz(z), radius * scale, 0, Math.PI * 2)
  ctx.fillStyle = '#afc8a7e0'
  ctx.fill()
  ctx.strokeStyle = '#23483a'
  ctx.lineWidth = 1.5
  ctx.stroke()

  if (active.firstContact) {
    const sign = Math.sign(active.end[2] - active.start[2])
    const markX = px(active.firstContact[0])
    const markZ = pz(active.firstContact[2] + sign * radius)
    ctx.fillStyle = '#a33d29'
    ctx.beginPath()
    ctx.moveTo(markX, markZ - 4.5)
    ctx.lineTo(markX + 4.5, markZ)
    ctx.lineTo(markX, markZ + 4.5)
    ctx.lineTo(markX - 4.5, markZ)
    ctx.closePath()
    ctx.fill()
  }
}
