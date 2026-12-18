import {
  Box3, BoxGeometry, CanvasTexture, CircleGeometry, ExtrudeGeometry, Group, Mesh, MeshStandardMaterial,
  Shape, SRGBColorSpace,
} from 'three'

function surroundBounds(wall) {
  const left = new Box3()
  const right = new Box3()
  const lintel = new Box3()
  wall.traverse((node) => {
    if (node.name.startsWith('wall-jamb-left-')) left.expandByObject(node)
    if (node.name.startsWith('wall-jamb-right-')) right.expandByObject(node)
    if (node.name === 'wall-lintel') lintel.expandByObject(node)
  })
  if (left.isEmpty() || right.isEmpty() || lintel.isEmpty()) return null
  return { left: left.max.x, right: right.min.x, top: lintel.min.y, front: left.min.z, back: left.max.z }
}

function stone(color) {
  return new MeshStandardMaterial({ color, roughness: .87 })
}

function place(parent, geometry, material, x, y, z) {
  const mesh = new Mesh(geometry, material)
  mesh.position.set(x, y, z)
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function block(parent, material, x, y, z, w, h, d) {
  return place(parent, new BoxGeometry(w, h, d), material, x, y, z)
}

function radialBlock(inner, outer, a, b) {
  const geometry = new Shape()
  geometry.moveTo(inner * Math.cos(a), inner * Math.sin(a))
  geometry.absarc(0, 0, inner, a, b, false)
  geometry.lineTo(outer * Math.cos(b), outer * Math.sin(b))
  geometry.absarc(0, 0, outer, b, a, true)
  geometry.closePath()
  return new ExtrudeGeometry(geometry, {
    depth: .065, steps: 1, curveSegments: 4, bevelEnabled: true, bevelSize: .006, bevelThickness: .006, bevelSegments: 1,
  })
}

function seal() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 192
  const ctx = canvas.getContext('2d')
  const metal = ctx.createLinearGradient(47, 0, 148, 190)
  metal.addColorStop(0, '#d7bd72')
  metal.addColorStop(.42, '#6a5830')
  metal.addColorStop(1, '#413923')
  ctx.fillStyle = metal
  ctx.fillRect(0, 0, 192, 192)
  ctx.beginPath()
  ctx.arc(96, 96, 83, 0, Math.PI * 2)
  ctx.lineWidth = 3
  ctx.strokeStyle = '#cab67b'
  ctx.stroke()
  ctx.fillStyle = '#b3b580'
  ctx.beginPath()
  ctx.moveTo(64, 157)
  ctx.quadraticCurveTo(109, 126, 130, 38)
  ctx.quadraticCurveTo(123, 118, 70, 159)
  ctx.fill()
  for (let i = 0; i < 8; i++) {
    const x = 78 + i * 6.5
    const y = 145 - i * 12.4
    const size = 39 - i * 3
    for (const direction of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.bezierCurveTo(x + direction * size * .4, y - 2,
        x + direction * size * .75, y - 8, x + direction * size, y - 20)
      ctx.quadraticCurveTo(x + direction * size * .48, y - 23, x, y)
      ctx.fill()
    }
  }
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return new MeshStandardMaterial({ map, metalness: .24, roughness: .63 })
}

export function entrance(wall) {
  const group = new Group()
  const opening = surroundBounds(wall)
  if (!opening) return group
  const { left, right, top, front, back } = opening
  const width = right - left
  const center = (left + right) / 2
  const sand = stone(0xc4a77f)
  const crests = [stone(0xdac7a3), stone(0xd0b993), stone(0xe3d2b3)]
  const pale = crests[2]
  const medallion = seal()

  for (const [z, sign] of [[front, -1], [back, 1]]) {
    const surround = new Group()
    surround.position.set(center, 0, z)
    surround.rotation.y = sign < 0 ? Math.PI : 0
    group.add(surround)
    const jamb = width / 2 + .10
    for (const x of [-jamb, jamb]) {
      block(surround, sand, x, top * .5, .036, .199, top, .091)
      block(surround, pale, x, top * .52, .083, .123, top * .79, .032)
      for (const [y, height, scale] of [[.067, .13, 1.2], [.158, .047, 1.13], [top - .057, .09, 1.21]]) {
        const rim = Math.sign(x) * (width / 2 + .1 * scale)
        block(surround, crests[0], rim, y, .047, .199 * scale, height, .114)
      }
    }
    block(surround, sand, 0, top + .08, .056, width + .52, .16, .125)
    block(surround, pale, 0, top + .17, .071, width + .57, .037, .152)
    block(surround, crests[1], 0, top + .024, .093, width + .42, .039, .11)

    const radius = Math.min(width * .55 + .12, .7)
    const firstAngle = Math.PI * .14
    const angleStep = (Math.PI - 2 * firstAngle) / 9
    const spring = top - .115
    for (let i = 0; i < 9; i++) {
      const a = firstAngle + i * angleStep
      const b = a + angleStep
      const outer = radius + (i === 4 ? .144 : .107)
      place(surround, radialBlock(radius, outer, a + .008, b - .008), crests[i % 3], 0, spring, .006)
    }
    const badge = place(surround, new CircleGeometry(.114, 48), medallion, 0, top + .326, .093)
    badge.castShadow = false
  }
  return group
}
