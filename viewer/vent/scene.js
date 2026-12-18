import {
  ACESFilmicToneMapping, BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry,
  DirectionalLight, DoubleSide, EquirectangularReflectionMapping, Fog, Group, HemisphereLight, LineDashedMaterial,
  LineLoop, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry,
  Scene, Sprite, SpriteMaterial,
  SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const radians = Math.PI / 180
const cameraDistance = 3.45

function texture(width, height, paint) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  paint(canvas.getContext('2d'), width, height)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  return map
}

function skylight() {
  const map = texture(512, 256, (ctx, width, height) => {
    const shade = ctx.createLinearGradient(0, 0, 0, height)
    shade.addColorStop(0, '#d8ebf3')
    shade.addColorStop(.38, '#f9f4df')
    shade.addColorStop(.55, '#839f91')
    shade.addColorStop(1, '#3b5450')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, width, height)
    for (const x of [16, 152, 350]) {
      ctx.fillStyle = '#fffaf0'
      ctx.fillRect(x, 35, 103, 68)
      ctx.fillStyle = '#a7b9ab'
      ctx.fillRect(x + 50, 35, 2, 68)
    }
    ctx.fillStyle = '#c4d8cf'
    for (const x of [116, 291, 452]) ctx.fillRect(x, 34, 2, 115)
  })
  map.mapping = EquirectangularReflectionMapping
  return map
}

function drawLeaves(ctx, x, y, length, turn, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.fillStyle = color
  ctx.fillRect(-length * .17, -length * .012, length * 2.2, length * .024)
  for (let i = 0; i < 9; i++) {
    const size = length * (1 - i / 11)
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.ellipse(i * length * .24, side * size * .18, size * .29, size * .095, side * -.75, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  ctx.restore()
}

function roofFinish() {
  return texture(512, 512, (ctx, width, height) => {
    const sunlight = ctx.createLinearGradient(30, height, width, 0)
    sunlight.addColorStop(0, '#b5c2ad')
    sunlight.addColorStop(.44, '#f0edcf')
    sunlight.addColorStop(1, '#d8e1cf')
    ctx.fillStyle = sunlight
    ctx.fillRect(0, 0, width, height)
    ctx.filter = 'blur(4px)'
    drawLeaves(ctx, 25, 65, 115, .4, '#506e6260')
    drawLeaves(ctx, 210, 144, 92, 1.35, '#506e6260')
    drawLeaves(ctx, 484, 456, 104, 3.68, '#506e6250')
    drawLeaves(ctx, 367, 464, 73, 4.1, '#506e6250')
  })
}

function foliage() {
  return texture(512, 512, (ctx, width, height) => {
    const base = ctx.createRadialGradient(180, 200, 15, 260, 236, 310)
    base.addColorStop(0, '#aab498')
    base.addColorStop(.7, '#74816b')
    base.addColorStop(1, '#647763')
    ctx.fillStyle = base
    ctx.fillRect(0, 0, width, height)
    ctx.filter = 'blur(6px)'
    drawLeaves(ctx, 112, 312, 122, -1.07, '#415f4b95')
    drawLeaves(ctx, 353, 283, 104, 3.22, '#546c5195')
    drawLeaves(ctx, 315, 61, 117, 1.76, '#e0ddb56e')
  })
}

function addFerns(stage) {
  const map = texture(256, 256, (ctx) => {
    ctx.filter = 'blur(1.7px)'
    drawLeaves(ctx, 172, 209, 85, -1.72, '#587552db')
    drawLeaves(ctx, 159, 210, 79, -2.40, '#677b4ceb')
    drawLeaves(ctx, 159, 210, 84, -1.20, '#76925beb')
    drawLeaves(ctx, 95, 207, 58, -2.58, '#486e55ed')
    drawLeaves(ctx, 97, 211, 59, -1.91, '#73905be8')
  })
  const material = new MeshBasicMaterial({
    map, opacity: .88, transparent: true, depthWrite: false, side: DoubleSide,
  })
  const geometry = new PlaneGeometry(.77, .67)
  const locations = [
    [-.69, -.43, -.12, -1.27, -.15],
    [-.35, -.52, .05, -1.08, 1.14],
    [.24, -.48, -.49, -1.23, .52],
    [.55, -.54, -.66, -.97, -.85],
  ]
  for (const [x, y, z, pitch, turn] of locations) {
    const plant = mesh(stage, geometry, material, x, y, z)
    plant.rotation.set(pitch, 0, turn)
  }
  return map
}

function mesh(parent, geometry, material, x, y, z) {
  const part = new Mesh(geometry, material)
  part.position.set(x, y, z)
  part.receiveShadow = true
  parent.add(part)
  return part
}

function box(parent, material, size, centre, bevel = 0) {
  const geometry = bevel ? new RoundedBoxGeometry(...size, 2, bevel) : new BoxGeometry(...size)
  return mesh(parent, geometry, material, ...centre)
}

function roof(stage, finish, understory) {
  const pane = new MeshStandardMaterial({ map: finish, roughness: .28, metalness: .13 })
  const rib = new MeshStandardMaterial({ color: 0x748f7e, metalness: .4, roughness: .36 })
  const lip = new MeshStandardMaterial({ color: 0xc4cdc0, metalness: .32, roughness: .31 })
  // Glazing and ribs wrap the 1.20 × 0.90 m opening, at or below the fixed sill.
  for (const side of [-1, 1]) {
    box(stage, pane, [1.45, .015, 2.85], [side * 1.345, -.1475, -.39])
    for (let i = 0; i <= 3; i++) {
      const x = side * (.611 + i * .39)
      box(stage, rib, [.022, .036, 2.85], [x, -.134, -.39], .005)
      box(stage, lip, [.01, .005, 2.85], [x, -.114, -.39], .002)
    }
  }
  for (const z of [-1.33, .54]) {
    box(stage, pane, [1.24, .015, .98], [0, -.1475, z])
    box(stage, rib, [4.12, .035, .022], [0, -.132, z], .005)
  }
  box(stage, new MeshStandardMaterial({ map: understory, roughness: .88 }),
    [5.2, .035, 4.2], [0, -.73, -.4])
}

function hardware(stage) {
  const bronze = new MeshStandardMaterial({ color: 0x99774e, metalness: .72, roughness: .29 })
  const enamel = new MeshStandardMaterial({ color: 0x405a4d, metalness: .34, roughness: .33 })
  box(stage, enamel, [.236, .03, .305], [.71, -.133, -.135], .007)
  box(stage, bronze, [.044, .03, .315], [.801, -.108, -.134], .006)

  return [0, 1].map(() => {
    const cylinder = new CylinderGeometry(.01, .01, .15, 32)
    cylinder.rotateZ(Math.PI / 2)
    const outline = new LineLoop(new BufferGeometry().setFromPoints(
      Array.from({ length: 48 }, (_, index) => {
        const theta = 2 * Math.PI * index / 48
        return new Vector3(-.055, .0115 * Math.cos(theta), .0115 * Math.sin(theta))
      })), new LineDashedMaterial({ color: 0xffe4b0, dashSize: .004, gapSize: .0015 }))
    outline.computeLineDistances()
    const stud = mesh(stage, cylinder, bronze, .7, 0, 0)
    stud.castShadow = true
    stud.add(outline)
    const socket = box(stage, enamel, [.030, .027, .030], [.790, 0, 0], .004)
    const upright = box(stage, enamel, [.024, 1, .016], [.813, 0, 0], .005)
    return { stud, socket, upright }
  })
}

function placeStuds(mounts, studs) {
  mounts.forEach(({ stud, socket, upright }, index) => {
    const { radius, angle } = studs[index]
    const y = radius * Math.sin(angle * radians) / 1000
    const z = -radius * Math.cos(angle * radians) / 1000
    stud.position.set(.7, y, z)
    socket.position.set(.790, y, z)
    upright.position.set(.813, (y - .108) / 2, z)
    upright.scale.y = y + .108
  })
}

function reticle() {
  const map = texture(96, 96, (ctx) => {
    ctx.beginPath()
    ctx.arc(48, 48, 23, 0, Math.PI * 2)
    ctx.fillStyle = '#fff5df70'
    ctx.fill()
    for (const [x, y] of [[10, 48], [86, 48], [48, 10], [48, 86]]) {
      ctx.moveTo(x, y)
      ctx.lineTo(48 + (x - 48) * .6, 48 + (y - 48) * .6)
    }
    ctx.strokeStyle = '#fff5df'
    ctx.lineWidth = 14
    ctx.stroke()
    ctx.strokeStyle = '#922c1d'
    ctx.lineWidth = 8
    ctx.stroke()
  })
  const marker = new Sprite(new SpriteMaterial({ map, depthTest: false, depthWrite: false, toneMapped: false }))
  marker.scale.set(.115, .115, 1)
  marker.renderOrder = 10
  return marker
}

function placeReticle(marker, witness, shaft) {
  marker.visible = Boolean(witness)
  if (!witness) return
  const [s, h] = witness.point
  marker.position.set(.645, h / 1000, -s / 1000)
  shaft.localToWorld(marker.position)
}

function outlineStockArm(outline, arm) {
  arm.geometry.computeBoundingBox()
  const { min, max } = arm.geometry.boundingBox
  const x = (min.x + max.x) / 2
  const points = []
  for (const y of [min.y, max.y]) {
    points.push(new Vector3(x, y, min.z), new Vector3(x, y, max.z))
  }
  outline.geometry.setFromPoints(points)
  outline.computeLineDistances()
}

function makeStage() {
  const world = new Scene()
  world.background = new Color(0xdbe4d7)
  world.fog = new Fog(0xdbe4d7, 2.65, 5.9)
  const environment = skylight()
  const finish = roofFinish()
  const understory = foliage()
  world.environment = environment
  world.environmentIntensity = .9

  const scenery = new Group()
  roof(scenery, finish, understory)
  const plants = addFerns(scenery)
  const mounts = hardware(scenery)
  const marker = reticle()
  const outline = new LineSegments(new BufferGeometry(), new LineDashedMaterial({
    color: 0xffe4b0, dashSize: .010, gapSize: .005, depthTest: false, toneMapped: false,
  }))
  outline.matrixAutoUpdate = false
  outline.renderOrder = 5
  outline.visible = false
  marker.visible = false
  scenery.add(marker, outline)
  const sun = new DirectionalLight(0xffecd1, 2.65)
  sun.position.set(-1.4, 3.3, -1.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -2, right: 2, bottom: -2, top: 2, near: .8, far: 6 })
  sun.shadow.normalBias = .0015
  world.add(scenery, sun, new HemisphereLight(0xf3fbff, 0x73846a, .85))
  return { world, scenery, mounts, marker, outline, maps: [finish, understory, environment, plants, marker.material.map] }
}

function initialCamera(canvas) {
  const camera = new PerspectiveCamera(24, 1, .05, 10)
  const target = new Vector3(.085, -.038, -.365)
  const azimuth = 32 * radians
  const elevation = 34 * radians
  const offset = new Vector3(Math.cos(azimuth) * Math.cos(elevation),
    Math.sin(elevation), -Math.sin(azimuth) * Math.cos(elevation)).multiplyScalar(cameraDistance)
  camera.position.copy(target).add(offset)
  camera.lookAt(target)
  const controls = new OrbitControls(camera, canvas)
  controls.target.copy(target)
  controls.enablePan = false
  controls.minDistance = 1.55
  controls.maxDistance = 4.65
  controls.minPolarAngle = .36
  controls.maxPolarAngle = 1.48
  controls.listenToKeyEvents(canvas)
  controls.update()
  controls.saveState()
  return { camera, controls }
}

function fitViewport(canvas, renderer, camera) {
  const { clientWidth: width, clientHeight: height } = canvas
  if (!width || !height) return false
  const ratio = Math.min(devicePixelRatio, 1.5)
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
  const aspect = width / height
  if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
    const halfHeight = Math.max(.705, .91 / aspect)
    camera.aspect = aspect
    camera.fov = 2 * Math.atan(halfHeight / cameraDistance) / radians
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
  }
  return true
}

export function mountScene(canvas) {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true })
  if (!context) return null
  const renderer = new WebGLRenderer({ canvas, context })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.1
  renderer.shadowMap.enabled = true
  const { world, scenery, mounts, marker, outline, maps } = makeStage()
  const { camera, controls } = initialCamera(canvas)
  let asset = null
  let outlinedGeometry = null

  function render() {
    if (fitViewport(canvas, renderer, camera)) renderer.render(world, camera)
  }

  controls.addEventListener('change', render)

  return {
    setAsset(scene) {
      if (asset) world.remove(asset)
      asset = scene
      if (!asset) {
        marker.visible = false
        outline.visible = false
        render()
        return
      }
      asset.traverse((part) => {
        if (!part.isMesh || part.material.transparent) return
        part.castShadow = true
        part.receiveShadow = true
      })
      world.add(asset)
    },
    draw({ studs, witness, stockOutline }) {
      if (!asset) return
      placeStuds(mounts, studs)
      placeReticle(marker, witness, asset.getObjectByName('Shaft'))
      outline.visible = Boolean(stockOutline)
      if (stockOutline) {
        const arm = stockOutline.getObjectByName('Arm')
        if (outlinedGeometry !== arm.geometry) {
          outlineStockArm(outline, arm)
          outlinedGeometry = arm.geometry
        }
        outline.matrix.copy(arm.matrixWorld)
        outline.matrixWorldNeedsUpdate = true
      }
      render()
    },
    reset() {
      controls.reset()
    },
    dispose() {
      controls.removeEventListener('change', render)
      controls.dispose()
      scenery.traverse((part) => {
        part.geometry?.dispose()
        part.material?.dispose()
      })
      for (const map of maps) map.dispose()
      world.traverse((part) => part.shadow?.dispose())
      renderer.dispose()
      if (asset) world.remove(asset)
    },
  }
}
