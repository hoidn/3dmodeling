import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight,
  DoubleSide, Fog, Group, HemisphereLight, InstancedMesh, LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PlaneGeometry, Quaternion, RepeatWrapping, SphereGeometry, SRGBColorSpace, Vector2, Vector3,
} from 'three'
import { entrance } from './entrance.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const up = new Vector3(0, 1, 0)
const unit = new Object3D()
const signs = [-1, 1]

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

function texture(width, height, draw, color = true) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d'))
  const map = new CanvasTexture(canvas)
  map.wrapS = map.wrapT = RepeatWrapping
  map.anisotropy = 8
  if (color) map.colorSpace = SRGBColorSpace
  return map
}

function grain(context, width, height, random, strength) {
  const data = context.getImageData(0, 0, width, height)
  for (let i = 0; i < data.data.length; i += 4) {
    const variation = (random() - .5) * strength
    for (let c = 0; c < 3; c++) data.data[i + c] += variation
  }
  context.putImageData(data, 0, 0)
}

function limestone(random) {
  return texture(768, 512, (ctx) => {
    ctx.fillStyle = '#9c876f'
    ctx.fillRect(0, 0, 768, 512)
    for (let row = 0; row < 4; row++) {
      const y = row * 128
      for (let col = -1; col < 3; col++) {
        const x = col * 256 + (row % 2) * 128
        const l = 60 + 13 * random()
        const h = 27 + 12 * random()
        const stone = ctx.createLinearGradient(0, y, 0, y + 126)
        stone.addColorStop(0, `hsl(${h} 42% ${l - 8}%)`)
        stone.addColorStop(.025, `hsl(${h} 48% ${l + 4}%)`)
        stone.addColorStop(.94, `hsl(${h} 39% ${l}%)`)
        stone.addColorStop(1, `hsl(${h} 32% ${l - 9}%)`)
        ctx.fillStyle = stone
        ctx.fillRect(x + 2, y + 2, 251, 125)
        for (let n = 0; n < 83; n++) {
          ctx.fillStyle = n % 2 ? '#806a491a' : '#fff8d52e'
          ctx.beginPath()
          ctx.ellipse(x + 4 + random() * 244, y + 4 + random() * 118, .6 + random() * 5, .3 + random(), -.2, 0, Math.PI * 2)
          ctx.fill()
        }
        for (let n = 0; n < 14; n++) {
          const cx = x + 10 + random() * 231
          const cy = y + 12 + random() * 102
          const radius = Math.min(38 + random() * 26, cx - x - 3, x + 253 - cx)
          const cloud = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
          cloud.addColorStop(0, n % 3 ? '#6d564520' : '#f4e8c045')
          cloud.addColorStop(1, '#b5a18b00')
          ctx.fillStyle = cloud
          ctx.save()
          ctx.beginPath()
          ctx.rect(x + 2, y + 3, 251, 123)
          ctx.clip()
          ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2)
          ctx.restore()
        }
      }
    }
    grain(ctx, 768, 512, random, 21)
  })
}

function tileTexture(random) {
  return texture(512, 512, (ctx) => {
    const colors = ['#d7c9a7', '#aebeaa', '#b9c7ae', '#eee3c7']
    ctx.fillStyle = '#404b3d'
    ctx.fillRect(0, 0, 512, 512)
    for (let i = 0; i < 4; i++) {
      const x = i % 2 * 256
      const y = Math.floor(i / 2) * 256
      ctx.fillStyle = colors[i]
      ctx.fillRect(x + 3, y + 3, 250, 250)
      ctx.strokeStyle = '#f5ead38c'
      ctx.strokeRect(x + 5, y + 5, 246, 246)
      for (let fleck = 0; fleck < 380; fleck++) {
        ctx.fillStyle = fleck % 2 ? '#70674a26' : '#f7f8ee60'
        ctx.fillRect(x + 7 + random() * 241, y + 7 + random() * 241, 1 + random() * 2, 1)
      }
    }
    grain(ctx, 512, 512, random, 14)
  })
}

function material(color, roughness = .75, extras = {}) {
  return new MeshStandardMaterial({ color, roughness, ...extras })
}

function instances(target, geometry, surface, parts, shadow = true) {
  if (!parts.length) return
  const mesh = new InstancedMesh(geometry, surface, parts.length)
  parts.forEach(({ at, size, rotation, color }, i) => {
    unit.position.fromArray(at)
    unit.scale.fromArray(size)
    unit.quaternion.copy(rotation ?? new Quaternion())
    unit.updateMatrix()
    mesh.setMatrixAt(i, unit.matrix)
    if (color) mesh.setColorAt(i, color)
  })
  mesh.castShadow = mesh.receiveShadow = shadow
  target.add(mesh)
  return mesh
}

function box(parts, x, y, z, w, h, length, rotation, color) {
  parts.push({ at: [x, y, z], size: [w, h, length], rotation, color })
}

function beam(parts, a, b, thickness, depth = thickness) {
  const axis = new Vector3(...b).sub(new Vector3(...a))
  const length = axis.length()
  const rotation = new Quaternion().setFromUnitVectors(up, axis.normalize())
  const middle = a.map((value, i) => (value + b[i]) / 2)
  box(parts, ...middle, thickness, length, depth, rotation)
}

function pavilion(target, layout, random) {
  const { wallWidth: width, wallZ, wallHeight, doorCenter } = layout
  const start = wallZ - 8.7
  const length = 17.4
  const end = start + length
  const eave = wallHeight + .14
  const roofRise = width * .30
  const beams = []
  const bars = []
  const masonry = []
  const glass = []
  const panes = 12
  const roofPoint = (i, z) => {
    const angle = Math.PI * i / panes
    return [width / 2 * (1 - Math.cos(angle)), eave + roofRise * Math.sin(angle), z]
  }
  for (let i = 0; i <= 8; i++) {
    const z = start + i * length / 8
    for (const x of [0, width]) {
      beam(beams, [x, .22, z], [x, eave + .11, z], .107)
      box(masonry, x, .24, z, .28, .48, .35)
      box(masonry, x, .54, z, .2, .12, .24)
    }
    for (let k = 0; k < panes; k++) {
      beam(beams, roofPoint(k, z), roofPoint(k + 1, z), .072, .11)
      if (i === 8) continue
      const nextZ = z + length / 8
      glass.push(roofPoint(k, z), roofPoint(k + 1, z), roofPoint(k, nextZ),
        roofPoint(k, nextZ), roofPoint(k + 1, z), roofPoint(k + 1, nextZ))
    }
  }
  for (let k = 0; k <= panes; k++) beam(bars, roofPoint(k, start), roofPoint(k, end), k % 3 === 0 ? .054 : .035)
  for (const x of [0, width]) {
    for (const y of [.60, 1.23, 2.15, 2.91]) beam(bars, [x, y, start], [x, y, end], .042)
    for (let i = 0; i < 16; i++) {
      const z = start + i * length / 16
      const nextZ = z + length / 16
      beam(bars, [x, .60, z], [x, eave, z], .034)
      glass.push([x, .6, z], [x, eave, z], [x, .6, nextZ], [x, .6, nextZ], [x, eave, z], [x, eave, nextZ])
      box(masonry, x, .28, (z + nextZ) / 2, .18, .56, nextZ - z - .009, undefined,
        new Color().setHSL(.10 + random() * .025, .22, .49 + random() * .11))
    }
    box(masonry, x, .57, (start + end) / 2, .24, .08, length)
  }
  for (const z of [start, end]) {
    beam(beams, [0, eave, z], [width, eave, z], .079)
    for (let i = 1; i < panes; i++) {
      const [x, y] = roofPoint(i, z)
      beam(bars, [x, 0, z], [x, y, z], .045)
    }
    for (const y of [1.08, 2.12, 2.90]) beam(bars, [0, y, z], [width, y, z], .046)
  }

  const cube = new BoxGeometry()
  instances(target, cube, material(0x253c30, .48, { metalness: .41 }), beams)
  instances(target, cube, material(0x355344, .46, { metalness: .32 }), bars)
  instances(target, cube, material(0xd4c0a2), masonry)
  const glazing = new BufferGeometry()
  glazing.setAttribute('position', new BufferAttribute(new Float32Array(glass.flat()), 3))
  glazing.computeVertexNormals()
  target.add(new Mesh(glazing, material(0x9fbcb7, .15, {
    side: DoubleSide, transparent: true, opacity: .105, depthWrite: false,
  })))

  const tiles = tileTexture(random)
  tiles.repeat.set((width + 4) / .88, (length + 8) / .88)
  const paving = new Mesh(new PlaneGeometry(width + 4, length + 8), material(0xffffff, .82, { map: tiles }))
  paving.rotation.x = -Math.PI / 2
  paving.position.set(width / 2, -.012, wallZ)
  paving.receiveShadow = true
  target.add(paving)

  const borders = []
  const diamonds = []
  const diamond = new Quaternion().setFromAxisAngle(up, Math.PI / 4)
  for (const x of [doorCenter - 1.23, doorCenter + 1.23]) {
    for (const edge of signs) box(borders, x + edge * .11, -.008, wallZ, .025, .009, length)
    for (let z = start + .28; z < end; z += .42) {
      box(diamonds, x, -.003, z, .102, .008, .102, diamond)
    }
  }
  instances(target, cube, material(0xa79670), borders, false).receiveShadow = true
  instances(target, cube, material(0x9a543d), diamonds, false).receiveShadow = true
}

class Leaves {
  positions = []
  colors = []

  triangle(a, b, c, color) {
    for (const point of [a, b, c]) this.positions.push(point.x, point.y, point.z)
    for (let i = 0; i < 3; i++) this.colors.push(color.r, color.g, color.b)
  }

  folded(start, end, width, color) {
    const spine = end.clone().sub(start)
    const across = spine.clone().cross(up).normalize().multiplyScalar(width)
    const fold = start.clone().lerp(end, .36).addScaledVector(up, width * .22)
    const shoulder = start.clone().lerp(end, .24)
    const taper = start.clone().lerp(end, .66)
    const left = shoulder.clone().add(across)
    const right = shoulder.clone().sub(across)
    const taperLeft = taper.clone().addScaledVector(across, .58).addScaledVector(up, -width * .16)
    const taperRight = taper.clone().addScaledVector(across, -.53).addScaledVector(up, -width * .16)
    this.triangle(start, left, fold, color)
    this.triangle(left, taperLeft, fold, color)
    this.triangle(taperLeft, end, fold, color)
    const highlight = color.clone().multiplyScalar(1.20)
    this.triangle(start, fold, right, highlight)
    this.triangle(right, fold, taperRight, highlight)
    this.triangle(taperRight, fold, end, highlight)
  }

  mesh(target, roughness, glow = 0x000000, shadows = true) {
    if (!this.positions.length) return
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(this.colors), 3))
    geometry.computeVertexNormals()
    const mesh = new Mesh(geometry, material(0xffffff, roughness, {
      side: DoubleSide, vertexColors: true, emissive: glow, emissiveIntensity: .32,
    }))
    mesh.castShadow = mesh.receiveShadow = shadows
    target.add(mesh)
  }
}

function fern(leaves, stems, origin, size, count, random, dark = false) {
  for (let i = 0; i < count; i++) {
    const angle = i * 2.39996 + .34 * random()
    const outward = new Vector3(Math.cos(angle), 0, Math.sin(angle))
    const side = outward.clone().cross(up)
    const reach = size * (.38 + random() * .58)
    const loft = size * (.51 + random() * .58)
    const fall = size * (.18 + random() * .25)
    const stem = (t) => origin.clone().addScaledVector(outward, reach * t)
      .addScaledVector(up, loft * Math.sin(t * 2.34) - fall * t * t)
    const color = new Color().setHSL(.214 + random() * .16, .31 + random() * .24,
      (dark ? .22 : .29) + random() * .17, SRGBColorSpace)
    let previous = origin
    for (let j = 1; j <= 15; j++) {
      const t = j / 16
      const a = stem(t)
      beam(stems, previous.toArray(), a.toArray(), size * .009 * (1 - t * .7))
      previous = a
      const pinna = size * (.026 + .242 * Math.sin(Math.PI * t) ** .83)
      for (const s of signs) {
        const b = a.clone().addScaledVector(side, s * pinna * (.82 + random() * .21))
          .addScaledVector(outward, pinna * (.36 + t * .48))
          .addScaledVector(up, -pinna * (.05 + random() * .44))
        leaves.folded(a, b, pinna * (.17 + random() * .13), color.clone().multiplyScalar(.82 + random() * .35))
      }
    }
    leaves.folded(previous, stem(1.05), size * .018, color)
  }
}

function palm(leaves, stems, origin, size, random) {
  const tree = (t) => origin.clone().add(new Vector3(-.08 * size * t ** 1.1, size * t, .072 * size * t * t))
  const top = tree(1)
  for (let i = 0; i < 27; i++) {
    const a = tree(i / 27)
    const b = tree((i + 1) / 27)
    const width = size * (.075 - .022 * i / 27)
    beam(stems, a.toArray(), b.toArray(), width)
    beam(stems, b.clone().addScaledVector(up, -.016).toArray(), b.toArray(), width * 1.10)
  }
  for (let i = 0; i < 14; i++) {
    const a = i * 2.39996
    const outward = new Vector3(Math.cos(a), -.04 + random() * .42, Math.sin(a)).normalize()
    const across = new Vector3(-Math.sin(a), .21 - random() * .42, Math.cos(a)).normalize()
    const hub = top.clone().addScaledVector(outward, size * (.14 + random() * .14))
    beam(stems, top.toArray(), hub.toArray(), size * .015)
    const color = new Color().setHSL(.18 + random() * .13, .53, .39 + random() * .22, SRGBColorSpace)
    for (let j = -6; j <= 6; j++) {
      const angle = j * .171
      const tip = hub.clone().addScaledVector(outward, Math.cos(angle) * size * (.27 + random() * .048))
        .addScaledVector(across, Math.sin(angle) * size * .34).addScaledVector(up, -.19 + .16 * Math.cos(angle))
      leaves.folded(hub, tip, size * .032, color.clone().multiplyScalar(.75 + random() * .32))
    }
  }
}

function flowers(leaves, blooms, stems, origin, size, random) {
  for (let i = 0; i < 13; i++) {
    const a = i * 2.39996
    const outward = new Vector3(Math.cos(a), 0, Math.sin(a))
    const branch = origin.clone().addScaledVector(outward, size * (.24 + random() * .12))
      .addScaledVector(up, size * (.49 + random() * .52))
    beam(stems, origin.toArray(), branch.toArray(), .013)
    leaves.folded(origin.clone().lerp(branch, .35), origin.clone().lerp(branch, .55).addScaledVector(outward, size * .29),
      size * .074, new Color(0x4a6a31))
    for (let j = 0; j < 6; j++) {
      const angle = a + j * Math.PI / 3
      const tip = branch.clone().add(new Vector3(Math.cos(angle), .35 + random() * .18, Math.sin(angle))
        .multiplyScalar(size * (.105 + random() * .04)))
      blooms.folded(branch, tip, size * .045, new Color(j % 3 ? 0xf26932 : 0xffa842))
    }
  }
}

function potGeometry() {
  const profile = [[.30, 0], [.35, .025], [.345, .064], [.367, .083], [.361, .1], [.379, .123], [.376, .142],
    [.454, .57], [.487, .58], [.502, .61], [.50, .671], [.481, .692], [.442, .69], [.425, .636], [.414, .568]]
  const shape = new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 48)
  const colors = []
  const position = shape.attributes.position
  for (let i = 0; i < position.count; i++) {
    const angle = Math.atan2(position.getZ(i), position.getX(i))
    const light = .83 + Math.sin(angle * 24) * .066 + Math.sin(angle * 31) * .055
    colors.push(light, light, light)
  }
  shape.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  return shape
}

function broadLeaves(leaves, stems, origin, size, random) {
  for (let n = 0; n < 11; n++) {
    const angle = n * 2.39996
    const axis = new Vector3(Math.cos(angle), 0, Math.sin(angle))
    const height = size * (.29 + .78 * random())
    const reach = size * (.26 + .25 * random())
    const root = origin.clone().addScaledVector(axis, .16 * reach).addScaledVector(up, .55 * height)
    const tip = origin.clone().addScaledVector(axis, reach * 1.6).addScaledVector(up, height)
    beam(stems, origin.toArray(), root.toArray(), .013 * size)
    const color = new Color().setHSL(.21 + .12 * random(), .47 + .13 * random(), .32 + .15 * random(), SRGBColorSpace)
    leaves.folded(root, tip, size * (.095 + .09 * random()), color)
  }
}

function hangingVines(leaves, stems, root, random) {
  for (let i = 0; i < 7; i++) {
    const angle = i * 2.39996
    const reach = .11 + random() * .18
    const length = .32 + random() * .56
    const at = (t) => root.clone().add(new Vector3(
      Math.cos(angle + t * 2.1) * reach, -length * t, Math.sin(angle + t * 2.1) * reach))
    let prev = root
    for (let k = 1; k < 12; k++) {
      const start = at(k / 12)
      const tip = start.clone().add(new Vector3(
        Math.cos(angle + k * 1.6) * .17, -.106, Math.sin(angle + k * 1.6) * .147))
      beam(stems, prev.toArray(), start.toArray(), .0039)
      const color = new Color().setHSL(.21 + random() * .13, .46, .31 + random() * .22, SRGBColorSpace)
      leaves.folded(start, tip, .049 + .025 * random(), color)
      prev = start
    }
  }
}

function skyGarden(target, { wallZ, wallWidth }, random) {
  const domeGeometry = new SphereGeometry(33, 48, 26)
  const xyz = domeGeometry.attributes.position
  const colors = []
  const horizon = new Color(0xdbe8cd)
  const sky = new Color(0x95c4cb)
  const sunlight = new Color(0xfffbe3)
  const sun = new Vector3(-.55, .53, -.66).normalize()
  const direction = new Vector3()
  for (let i = 0; i < xyz.count; i++) {
    direction.fromBufferAttribute(xyz, i).normalize()
    const blue = Math.pow(Math.max(0, direction.y), .69)
    const color = horizon.clone().lerp(sky, blue)
    color.lerp(sunlight, .86 * Math.pow(Math.max(0, direction.dot(sun)), 16))
    colors.push(color.r, color.g, color.b)
  }
  domeGeometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  const dome = new Mesh(domeGeometry, new MeshBasicMaterial({
    side: BackSide, vertexColors: true, depthWrite: false, fog: false, toneMapped: false,
  }))
  dome.position.set(wallWidth / 2, 0, wallZ)
  dome.renderOrder = -5
  target.add(dome)

  const land = new Mesh(new PlaneGeometry(64, 64), material(0xa3b294))
  land.position.set(wallWidth / 2, -.06, wallZ)
  land.rotation.x = -Math.PI / 2
  target.add(land)
  const trees = []
  const foliage = new Leaves()
  for (const side of signs) {
    for (let i = 0; i < 12; i++) {
      const x = -.9 + i * (wallWidth + 2) / 11 + (random() - .5) * .93
      const z = wallZ + side * (9.75 + random() * 5.5)
      const height = 2.1 + random() * 3.4
      const start = new Vector3(x, 0, z)
      const crown = start.clone().add(new Vector3((random() - .5) * .63, height, 0))
      beam(trees, start.toArray(), crown.toArray(), height * .051)
      const color = new Color().setHSL(.21 + random() * .15, .29, .32 + random() * .14, SRGBColorSpace)
      for (let k = 0; k < 13; k++) {
        const angle = k * 2.39996
        const arm = crown.clone().add(new Vector3(Math.cos(angle) * (.58 + random() * .72),
          -.08 - random() * .94, Math.sin(angle) * (.92 + random() * .42)))
        beam(trees, crown.clone().addScaledVector(up, -.76).toArray(), arm.toArray(), .028)
        for (let j = 0; j < 14; j++) {
          const phase = j * 2.39996
          const a = arm.clone().add(new Vector3(Math.cos(phase) * random() * .42, random() * .59, Math.sin(phase) * random() * .35))
          const b = a.clone().add(new Vector3(Math.cos(phase) * .52, -.16 + random() * .72, Math.sin(phase) * .57))
          foliage.folded(a, b, .13 + random() * .18, color.clone().multiplyScalar(.68 + random() * .64))
        }
      }
    }
  }
  instances(target, new CylinderGeometry(.5, .57, 1, 8), material(0x6e7860), trees, false)
  foliage.mesh(target, .94, 0x294335, false)
}

function garden(target, { wallZ, wallWidth, wallHeight, doorCenter, wallProbeX }, random) {
  const pots = []
  const baskets = []
  const soil = []
  const stems = []
  const trunks = []
  const leaves = new Leaves()
  const blooms = new Leaves()
  const centers = [doorCenter, wallProbeX]
  const furthest = Math.max(...centers)
  const nearest = Math.min(...centers)
  const leftBed = nearest - (nearest < 1.4 ? .71 : 1.17)
  const rightBed = Math.min(wallWidth - .65, furthest + 1.04)
  function plant(x, z, scale, kind, fullness = 12, dark = false) {
    if (Math.abs(z - wallZ) < 2.9 + scale * 1.25) {
      const clearance = Math.min(...centers.map((center) => Math.abs(center - x))) - .33
      scale = Math.min(scale, clearance / 1.24)
      if (scale < .23) return
    }
    const tint = new Color().setHSL(.047 + random() * .046, .46, .42 + random() * .16, SRGBColorSpace)
    pots.push({ at: [x, -.01, z], size: [scale, scale, scale], color: tint })
    soil.push({ at: [x, scale * .559, z], size: [scale, scale, scale] })
    const origin = new Vector3(x, scale * .58, z)
    if (kind === 'palm') palm(leaves, trunks, origin, scale * 2.35, random)
    else if (kind === 'flowers') flowers(leaves, blooms, stems, origin, scale * 1.27, random)
    else if (kind === 'broad') broadLeaves(leaves, stems, origin, scale * 1.21, random)
    else fern(leaves, stems, origin, scale * 1.17, fullness, random, dark)
  }
  for (const side of signs) {
    const z = (d) => wallZ + side * d
    plant(leftBed, z(1.00), nearest < 1.4 ? .55 : .93, 'fern', 20, true)
    plant(rightBed, z(.49), .92, 'fern', 20, true)
    if (nearest > 1.4) plant(nearest - .91, z(1.64), .83, 'broad', 12, true)
    plant(furthest + .81, z(1.47), .80, 'broad', 12, true)
    plant(Math.min(doorCenter + .92, rightBed), z(4.35), 1.04, 'palm')
    plant(doorCenter - .67, z(3.84), .63, 'flowers')
    plant(doorCenter + .85, z(5.25), .75, 'flowers')
    plant(doorCenter - .98, z(5.90), .95, 'fern', 17)
    plant(doorCenter - .59, z(7.92), .71, 'broad')
    plant(doorCenter + 1.14, z(7.98), 1.12, 'fern', 16)
    plant(doorCenter - 1.26, z(7.72), .85, 'palm')
    for (const sign of signs) {
      const x = doorCenter + sign * 1.12
      const y = wallHeight - .34
      const roofY = wallHeight + .14 + wallWidth * .30 * Math.sqrt(1 - (2 * x / wallWidth - 1) ** 2)
      const mountZ = z(.43)
      baskets.push({ at: [x, y -.20, mountZ], size: [.54, .38, .54] })
      hangingVines(leaves, stems, new Vector3(x, y, mountZ), random)
      for (const swivel of signs) {
        beam(stems, [x + swivel * .23, y, mountZ], [x, roofY, wallZ], .012)
      }
    }
    for (let k = 0; k < 8; k++) {
      const distance = 1.0 + k * .97 + random() * .20
      const plants = ['fern', 'palm', 'broad', 'flowers']
      plant(wallWidth - .49 - random() * .29, z(distance), .57 + random() * .38, plants[k % 4], 12)
      if (nearest > 1.4 || distance > 3) {
        plant(.45 + random() * .25, z(distance + .3), .54 + random() * .41, plants[(k + 2) % 4], 12)
      }
    }
  }
  const planter = potGeometry()
  const clay = texture(512, 256, (ctx) => {
    const slip = ctx.createLinearGradient(0, 0, 0, 256)
    slip.addColorStop(0, '#bdb7ac')
    slip.addColorStop(.19, '#f6f2e9')
    slip.addColorStop(.45, '#e3dbcf')
    slip.addColorStop(.73, '#f3e9d8')
    slip.addColorStop(.91, '#d6cbc0')
    slip.addColorStop(1, '#b8ad9e')
    ctx.fillStyle = slip
    ctx.fillRect(0, 0, 512, 256)
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = i % 3 ? '#89736738' : '#b0c29b43'
      ctx.fillRect(random() * 512, random() * 256, 1 + random() * 5, 1 + random() * 3)
    }
    grain(ctx, 512, 256, random, 26)
  })
  instances(target, planter, material(0xffffff, .84, { vertexColors: true, map: clay, bumpMap: clay, bumpScale: .009 }), pots)
  instances(target, planter, material(0xa78a65, .87, { vertexColors: true, map: clay }), baskets)
  instances(target, new CylinderGeometry(.414, .412, .028, 32), material(0x332c1f), soil)
  instances(target, new BoxGeometry(), material(0x567038), stems)
  instances(target, new CylinderGeometry(.5, .53, 1, 13), material(0x6b5e44), trunks)
  leaves.mesh(target, .69, 0x12321e)
  blooms.mesh(target, .55, 0xd44410)
}

export function glasshouse(scene, layout) {
  const random = randomFrom(117)
  const target = new Group()
  pavilion(target, layout, random)
  garden(target, layout, random)
  skyGarden(target, layout, random)
  scene.background = new Color(0xd5e8d9)
  scene.fog = new Fog(0xdbe8cd, 6.8, 23)
  target.add(new HemisphereLight(0xe7f1f0, 0xa5a07b, 1.50))
  const sun = new DirectionalLight(0xffe1b1, 2.68)
  sun.position.set(layout.wallWidth / 2 - 4.9, 9.5, layout.wallZ - 3.8)
  sun.target.position.set(layout.wallWidth / 2, 0, layout.wallZ + .6)
  sun.castShadow = true
  const extent = 7.8
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, bottom: -extent, top: extent, near: .2, far: 26 })
  sun.shadow.mapSize.set(1536, 1536)
  sun.shadow.normalBias = .025
  sun.shadow.bias = -.00016
  sun.shadow.radius = 3
  target.add(sun, sun.target)

  const glow = new DirectionalLight(0xd9efe8, .76)
  glow.position.set(layout.wallWidth / 2 + 2.9, 4.5, layout.wallZ + 9)
  target.add(glow)
  scene.add(target)
  return target
}

export function dressStone(glb) {
  const stone = limestone(randomFrom(218))
  const wall = new Group()
  const surface = material(0xffffff, .86, { map: stone, bumpMap: stone, bumpScale: .028, side: DoubleSide })
  const patches = []
  glb.updateMatrixWorld(true)
  glb.traverse((node) => {
    if (!node.isMesh) return
    const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld)
    geometry.computeBoundingBox()
    const spread = geometry.boundingBox.getSize(new Vector3())
    const axes = spread.y < .02 ? ['x', 'z'] : spread.x < .02 ? ['z', 'y'] : ['x', 'y']
    const position = geometry.attributes.position
    const point = new Vector3()
    const uv = []
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i)
      uv.push(point[axes[0]] / 2.15, point[axes[1]] / 1.4)
    }
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
    patches.push(geometry)
  })
  const mesh = new Mesh(mergeGeometries(patches), surface)
  for (const geometry of patches) geometry.dispose()
  mesh.castShadow = mesh.receiveShadow = true
  wall.add(mesh, entrance(glb))
  return wall
}
