import {
  ACESFilmicToneMapping, PCFShadowMap, PerspectiveCamera, Scene, Vector2, WebGLRenderer,
} from 'three'
import { fixtures } from '../src/fixture.js'
import { glasshouse } from './conservatory.js'
import { showEvidence } from './evidence.js'
import { dispose, drawPlan, loadStructure } from './structure.js'

const $ = (id) => document.getElementById(id)
const { cases, assets } = JSON.parse($('doorway-data').textContent)
const walk = $('walk')
const play = $('play')
const direction = $('direction')
const overlay = $('overlay')
const fixture = $('fixture')
const probe = $('probe')
const plan = $('plan')
const message = $('viewer-message')
const status = $('walk-status')
const buttons = [...document.querySelectorAll('[data-variant]')]
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const scene = new Scene()
const camera = new PerspectiveCamera(79, 1, .025, 38)
let renderer
let garden
let structure
let loaded
let selected
let route
let variant = 'sealed'
let generation = 0
let animation
let phase = 'loading'
let graphicsError

function setupRenderer() {
  try {
    const context = walk.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true })
    if (!context) throw new Error('WebGL 2 is unavailable')
    renderer = new WebGLRenderer({ canvas: walk, context })
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    renderer.shadowMap.autoUpdate = false
  } catch {
    graphicsError = 'The 3D view needs WebGL 2. Try a current browser with hardware acceleration enabled. The floor plan and evidence are available below.'
  }
}

function layout(entry) {
  return fixtures.find(({ id }) => entry.fixture === id)
}

function render() {
  if (renderer && structure) {
    const maxWidth = 1080
    const maxHeight = 720
    const ratio = Math.min(devicePixelRatio, 1.4, maxWidth / walk.clientWidth, maxHeight / walk.clientHeight)
    const bufferWidth = Math.max(1, Math.floor(walk.clientWidth * ratio))
    const bufferHeight = Math.max(1, Math.floor(walk.clientHeight * ratio))
    if (walk.width !== bufferWidth || walk.height !== bufferHeight) renderer.setSize(bufferWidth, bufferHeight, false)
    camera.aspect = walk.clientWidth / Math.max(1, walk.clientHeight)
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  if (structure && route) {
    const { capsule, exports } = selected.report
    drawPlan(plan, structure, layout(selected), exports.collision.routes, route,
      camera.position.toArray(), 2 * capsule.radiusMeters)
  }
}

function pose([x, y, z]) {
  camera.position.set(x, y, z)
  camera.lookAt(x, y, z + Math.sign(route.end[2] - route.start[2]))
  render()
}

function stop() {
  cancelAnimationFrame(animation)
  animation = undefined
}

function markOutcome(element, path) {
  element.textContent = path.observedPass ? 'Clear' : 'Blocked'
  element.classList.toggle('failure', !path.passed)
}

function describe(collider) {
  if (collider.probe === 'door') {
    return collider.observedPass ? 'The doorway works.' : 'Looks open. Walk blocked.'
  }
  return collider.observedPass ? 'The wall is missing.' : 'The wall holds.'
}

function showSelection() {
  const { report } = selected
  const visible = report.exports.environment.routes.find(({ probe, direction }) => probe === route.probe && direction === route.direction)
  $('verdict').textContent = describe(route)
  markOutcome($('render-result'), visible)
  markOutcome($('collision-result'), route)
  const provenance = variant === 'clean' ? 'Scripted rebuild' : 'Injected fault'
  $('path-provenance').textContent = ' · ' + provenance
  const build = $('build-status')
  build.textContent = provenance + (report.passed ? ' · Build passed' : ' · Build failed')
  build.classList.toggle('failure', !report.passed)
  $('play-label').textContent = route.probe === 'door' ? 'Walk through' : 'Test wall'
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.variant === variant))
  status.textContent = variant === 'sealed' && route.probe === 'door' ? 'Can you get to the next bay?' :
    route.probe === 'door' ? 'Try the opening in either direction.' : 'The wall should stop this route.'
  showEvidence($('evidence-body'), selected, assets)
}

function finishWalk() {
  phase = 'finished'
  $('play-label').textContent = 'Replay walk'
  if (route.probe === 'door') {
    status.textContent = route.observedPass ? 'You reached the next bay.' :
      overlay.checked ? 'The collision mesh seals the open doorway.' : 'You hit an invisible barrier. Show collision to see it.'
  } else {
    status.textContent = route.observedPass ? 'You walked through where the wall should be.' :
      'Wall stopped the walk as expected.'
  }
}

function walkRoute() {
  if (phase === 'loading' || phase === 'error') return
  stop()
  phase = 'walking'
  $('play-label').textContent = 'Restart walk'
  status.textContent = 'Walking…'
  const start = route.start
  const end = route.firstContact ?? route.end
  pose(start)
  if (reducedMotion.matches) {
    pose(end)
    finishWalk()
    return
  }
  const began = performance.now()
  const duration = 2950
  function step(now) {
    const fraction = Math.max(0, Math.min(1, (now - began) / duration))
    pose(fraction === 1 ? end : [start[0], start[1], start[2] + fraction * (end[2] - start[2])])
    if (fraction === 1) finishWalk()
    else animation = requestAnimationFrame(step)
  }
  animation = requestAnimationFrame(step)
}

async function select({ autoplay = false } = {}) {
  const token = ++generation
  stop()
  phase = 'loading'
  play.disabled = true
  selected = cases.find((entry) => entry.fixture === fixture.value && entry.variant === variant)
  route = selected.report.exports.collision.routes.find((route) => route.probe === probe.value && route.direction === direction.value)
  showSelection()
  try {
    if (loaded !== selected) {
      message.hidden = false
      message.textContent = 'Opening the conservatory…'
      const fresh = await loadStructure(selected, assets)
      if (token !== generation) {
        dispose(fresh.group)
        return
      }
      if (renderer && loaded?.fixture !== selected.fixture) {
        if (garden) dispose(garden)
        garden = glasshouse(scene, layout(selected))
      }
      if (structure) dispose(structure.group)
      scene.add(fresh.group)
      structure = fresh
      loaded = selected
      if (renderer) renderer.shadowMap.needsUpdate = true
    }
    structure.overlay.visible = overlay.checked
    pose(route.start)
    message.hidden = !graphicsError
    message.textContent = graphicsError ?? ''
    phase = 'idle'
    play.disabled = false
    if (autoplay) walkRoute()
  } catch (error) {
    phase = 'error'
    message.textContent = 'The scene could not open. Rebuild this copy, or use the report below to inspect the measurements.'
    message.hidden = false
    console.error(error)
  }
}

setupRenderer()
walk.addEventListener('webglcontextlost', (event) => {
  event.preventDefault()
  graphicsError = 'The 3D view lost its graphics context. Reload the page to try again.'
  renderer = undefined
  message.textContent = graphicsError
  message.hidden = false
})
play.addEventListener('click', walkRoute)
for (const input of [fixture, probe, direction]) input.addEventListener('change', () => select())
overlay.addEventListener('change', () => {
  if (!structure || phase === 'loading') return
  structure.overlay.visible = overlay.checked
  if (phase === 'finished') finishWalk()
  render()
})
for (const button of buttons) button.addEventListener('click', () => {
  variant = button.dataset.variant
  if (variant === 'missing') probe.value = 'wall'
  select({ autoplay: variant !== 'sealed' })
})
document.querySelector('.mast-link').addEventListener('click', () => { $('evidence').open = true })
const resize = new ResizeObserver(() => {
  if (phase !== 'loading') render()
})
resize.observe(walk)
resize.observe(plan)

window.doorway = {
  getState() {
    return {
      ready: !!structure && phase !== 'loading' && phase !== 'error',
      phase,
      fixture: fixture.value,
      variant,
      probe: probe.value,
      direction: direction.value,
      overlay: overlay.checked,
      camera: camera.position.toArray(),
      cameraQuaternion: camera.quaternion.toArray(),
      projection: {
        fov: camera.fov, aspect: camera.aspect, near: camera.near, far: camera.far,
        matrix: camera.projectionMatrix.toArray(),
      },
      exposure: renderer?.toneMappingExposure ?? null,
      drawingBuffer: renderer?.getDrawingBufferSize(new Vector2()).toArray() ?? null,
    }
  },
  setPose(position) {
    if (!structure || !renderer || phase === 'loading' || position.length !== 3 || !position.every(Number.isFinite)) {
      throw new Error('A loaded 3D scene and a finite XYZ camera position are required')
    }
    stop()
    phase = 'inspection'
    $('play-label').textContent = 'Replay walk'
    pose(position)
    return this.getState()
  },
}

select()
