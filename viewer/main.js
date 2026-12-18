import {
  ACESFilmicToneMapping, Color, PCFShadowMap, PerspectiveCamera, Scene, Vector2, WebGLRenderer,
} from 'three'
import { fixtures } from '../src/fixture.js'
import { capsule, routes } from '../src/paths.js'
import { glasshouse } from './conservatory.js'
import { showEvidence, showPilotEvidence, showWorkflow } from './evidence.js'
import { checkWalls, exampleWalls, pilotSelection, readProbeInputs } from './pilot.js'
import { dispose, drawPlan, loadPilotStructure, loadStructure, pilotPlan } from './structure.js'

const $ = (id) => document.getElementById(id)
const { cases, assets, receipt } = JSON.parse($('doorway-data').textContent)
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
const pilotScene = new Scene()
pilotScene.background = new Color(0xd9e2df)
const camera = new PerspectiveCamera(79, 1, .025, 38)
const pilotEvidence = $('pilot-evidence')
const pilotOverall = $('pilot-overall')
const repairPilot = $('repair-pilot')
const resetPilot = $('reset-pilot')
const pilotFields = [
  ['doorCenter', $('door-x')], ['wallProbeX', $('wall-x')], ['wallZ', $('wall-z')],
  ['wallThickness', $('wall-thickness')],
]
const pilotFiles = [
  ['environment', $('visible-wall'), $('visible-source')],
  ['collision', $('collision-wall'), $('collision-source')],
]
const measuredPlanLabel = plan.getAttribute('aria-label')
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
let walkthroughSettings
let example
let sources
let previewRoutes
let checked
let pilotStructure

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
  const activeStructure = walkthroughSettings ? pilotStructure : structure
  if (renderer && activeStructure) {
    const maxWidth = 1080
    const maxHeight = 720
    const ratio = Math.min(devicePixelRatio, 1.4, maxWidth / walk.clientWidth, maxHeight / walk.clientHeight)
    const bufferWidth = Math.max(1, Math.floor(walk.clientWidth * ratio))
    const bufferHeight = Math.max(1, Math.floor(walk.clientHeight * ratio))
    if (walk.width !== bufferWidth || walk.height !== bufferHeight) renderer.setSize(bufferWidth, bufferHeight, false)
    camera.aspect = walk.clientWidth / Math.max(1, walk.clientHeight)
    camera.updateProjectionMatrix()
    renderer.render(walkthroughSettings ? pilotScene : scene, camera)
  }
  if (activeStructure && route) {
    const { capsule, exports } = walkthroughSettings ? checked.report : selected.report
    drawPlan(plan, activeStructure, layout(selected), exports.collision.routes, route,
      camera.position.toArray(), 2 * capsule.radiusMeters)
  } else if (previewRoutes) {
    const active = activePath(previewRoutes)
    drawPlan(plan, pilotPlan([], [], previewRoutes), undefined, previewRoutes, active, active.start,
      2 * capsule.radiusMeters)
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

function activePath(paths) {
  return paths.find((path) => path.probe === probe.value && path.direction === direction.value)
}

function selectedPath(report, kind) {
  return activePath(report.exports[kind].routes)
}

function showPilotSelection() {
  const visible = selectedPath(checked.report, 'environment')
  const selection = pilotSelection(visible, route)
  $('verdict').textContent = selection.title
  markOutcome($('render-result'), visible)
  markOutcome($('collision-result'), route)
  $('play-label').textContent = route.probe === 'door' ? 'Walk through' : 'Test wall'
  status.textContent = selection.details
}

function showSelection() {
  const { report } = selected
  const visible = selectedPath(report, 'environment')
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
  if (receipt) {
    const buildLabel = buttons.find(({ dataset }) => dataset.variant === variant).textContent
    $('geometry-heading').textContent = 'Selected geometry · ' + fixture.selectedOptions[0].textContent + ' · ' + buildLabel
  }
  showEvidence($('evidence-body'), selected, assets)
}

function finishWalk() {
  phase = 'finished'
  $('play-label').textContent = 'Replay walk'
  if (walkthroughSettings) {
    const visible = selectedPath(checked.report, 'environment')
    const { details } = pilotSelection(visible, route)
    status.textContent = details || (route.observedPass ? 'The capsule reached the route end.' :
      'The capsule stopped at the expected wall depth.')
    return
  }
  if (route.probe === 'door') {
    status.textContent = route.observedPass ? 'You reached the next bay.' :
      overlay.checked ? 'The collision mesh seals the open doorway.' : 'You hit an invisible barrier. Show collision to see it.'
  } else {
    status.textContent = route.observedPass ? 'You walked through where the wall should be.' :
      'Wall stopped the walk as expected.'
  }
}

function walkRoute() {
  if (!route || phase === 'loading' || phase === 'error') return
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

function beginSelection() {
  const token = ++generation
  stop()
  phase = 'loading'
  play.disabled = true
  return token
}

async function select({ autoplay = false } = {}) {
  const token = beginSelection()
  selected = cases.find((entry) => entry.fixture === fixture.value && entry.variant === variant)
  route = selectedPath(selected.report, 'collision')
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
    if (token !== generation) return
    phase = 'error'
    message.textContent = 'The scene could not open. Rebuild this copy, or use the report below to inspect the measurements.'
    message.hidden = false
    console.error(error)
  }
}

function selectPilotPath({ autoplay = false } = {}) {
  if (!checked) return render()
  stop()
  route = selectedPath(checked.report, 'collision')
  showPilotSelection()
  pilotStructure.overlay.visible = overlay.checked
  pose(route.start)
  message.hidden = !graphicsError
  message.textContent = graphicsError ?? ''
  phase = 'idle'
  play.disabled = false
  if (autoplay) walkRoute()
}

function invalidatePilot() {
  const token = beginSelection()
  checked = undefined
  previewRoutes = undefined
  route = undefined
  if (pilotStructure) dispose(pilotStructure.group)
  pilotStructure = undefined
  plan.getContext('2d').clearRect(0, 0, plan.width, plan.height)
  pilotEvidence.replaceChildren()
  pilotEvidence.hidden = true
  pilotOverall.textContent = ''
  $('pilot-replay').hidden = true
  setPlanPreview(true)
  for (const id of ['render-result', 'collision-result']) {
    $(id).textContent = '—'
    $(id).classList.remove('failure')
  }
  status.textContent = ''
  return token
}

function setPlanPreview(preview) {
  $('plan-title').textContent = preview ? 'Probe preview' : 'Waist-height slice'
  $('plan-legend').hidden = preview
  plan.setAttribute('aria-label', preview ? 'Preview of the specified probe paths' : measuredPlanLabel)
}

function showPilotSources() {
  for (const [kind, , description] of pilotFiles) {
    const source = sources[kind]
    description.textContent = source.label + ' · ' + source.file.name
  }
  $('path-provenance').textContent = sources.collision === example.sources.collision ? ' · Injected fault' : ''
}

function pilotMessage(text, failure = false) {
  message.hidden = false
  message.textContent = text
  const feedback = $('pilot-feedback')
  feedback.textContent = text
  feedback.classList.toggle('failure', failure)
}

function pilotError(error) {
  phase = 'error'
  $('verdict').textContent = 'Check unavailable'
  pilotMessage(error.message, true)
}

function previewPilot(spec) {
  previewRoutes = routes(null, spec)
  render()
}

function editPilot() {
  invalidatePilot()
  repairPilot.disabled = false
  phase = 'pending'
  $('verdict').textContent = 'Ready to check'
  try {
    previewPilot(readProbeInputs(pilotFields))
    pilotMessage('Inputs changed. Select Check paths to update the results.')
  } catch (error) {
    pilotError(error)
  }
}

async function selectPilot(spec, { autoplay = false } = {}) {
  const previous = autoplay ? checked : undefined
  const token = invalidatePilot()
  repairPilot.disabled = true
  $('verdict').textContent = 'Checking paths…'
  pilotMessage('Checking both wall exports…')
  previewPilot(spec)
  try {
    const result = await checkWalls(sources, spec, previous)
    if (token !== generation) return
    pilotStructure = loadPilotStructure(result.walls, result.report.exports.collision.routes)
    pilotScene.add(pilotStructure.group)
    checked = result
    previewRoutes = undefined
    setPlanPreview(false)
    const { report } = result
    pilotOverall.textContent = report.passed ? 'Overall · Pass' : 'Overall · Fail'
    pilotOverall.classList.toggle('failure', !report.passed)
    showPilotEvidence(pilotEvidence, report)
    pilotEvidence.hidden = false
    const feedback = $('pilot-feedback')
    feedback.textContent = pilotOverall.textContent
    feedback.classList.toggle('failure', !report.passed)
    $('pilot-replay').hidden = false
    selectPilotPath({ autoplay })
  } catch (error) {
    if (token !== generation) return
    pilotError(error)
  } finally {
    if (token === generation) repairPilot.disabled = false
  }
}

function checkPilot({ repair = false } = {}) {
  let spec
  try {
    spec = readProbeInputs(pilotFields)
  } catch (error) {
    invalidatePilot()
    pilotError(error)
    return
  }
  if (repair) {
    sources = { ...sources, collision: example.repaired }
    repairPilot.hidden = true
    resetPilot.focus()
    showPilotSources()
  }
  selectPilot(spec, { autoplay: repair })
}

function resetExample() {
  $('pilot-example').textContent = fixture.selectedOptions[0].textContent + ' example'
  sources = example.sources
  repairPilot.hidden = false
  for (const [name, input] of pilotFields) input.value = example.spec[name]
  showPilotSources()
  selectPilot(example.spec, { autoplay: true })
}

function showPilotMode(active) {
  document.body.dataset.mode = active ? 'pilot' : 'walkthrough'
  for (const id of ['inspect-evidence', 'enter-pilot', 'fixture-choice', 'build-choice', 'evidence']) $(id).hidden = active
  for (const id of ['leave-pilot', 'choose-walls', 'pilot-controls', 'pilot-overall']) $(id).hidden = !active
  if (!active) {
    $('plan-title').textContent = 'Floor plan'
    $('plan-legend').hidden = false
    plan.setAttribute('aria-label', measuredPlanLabel)
  }
  $('stop-label').textContent = active ? 'Capsule stop' : 'Contact'
  walk.setAttribute('aria-label', active ? 'First-person view of the checked wall exports' :
    'First-person conservatory walkthrough')
}

function enterPilot() {
  walkthroughSettings = { probe: probe.value, direction: direction.value, overlay: overlay.checked }
  example = exampleWalls(cases, assets, layout(selected))
  probe.value = 'door'
  overlay.checked = true
  showPilotMode(true)
  $('leave-pilot').focus()
  resetExample()
}

function leavePilot() {
  invalidatePilot()
  const settings = walkthroughSettings
  walkthroughSettings = undefined
  example = undefined
  sources = undefined
  probe.value = settings.probe
  direction.value = settings.direction
  overlay.checked = settings.overlay
  showPilotMode(false)
  $('enter-pilot').focus()
  select()
}

setupRenderer()
walk.addEventListener('webglcontextlost', (event) => {
  event.preventDefault()
  graphicsError = 'The 3D view lost its graphics context. Reload the page to try again.'
  renderer = undefined
  if (!walkthroughSettings || checked) {
    message.textContent = graphicsError
    message.hidden = false
  }
})
play.addEventListener('click', walkRoute)
fixture.addEventListener('change', () => select())
for (const input of [probe, direction]) {
  input.addEventListener('change', () => walkthroughSettings ? selectPilotPath() : select())
}
overlay.addEventListener('change', () => {
  const activeStructure = walkthroughSettings ? pilotStructure : structure
  if (!activeStructure || phase === 'loading') return
  activeStructure.overlay.visible = overlay.checked
  if (phase === 'finished') finishWalk()
  render()
})
for (const button of buttons) button.addEventListener('click', () => {
  variant = button.dataset.variant
  if (variant === 'missing') probe.value = 'wall'
  select({ autoplay: variant !== 'sealed' })
})
const evidence = $('evidence')
const evidenceSummary = evidence.querySelector('summary')
if (receipt) {
  $('evidence-link-label').textContent = 'View workflow'
  evidenceSummary.textContent = 'View workflow'
  $('geometry-heading').hidden = false
  showWorkflow($('workflow-evidence'), receipt, async (entry, link) => {
    fixture.value = entry.fixture
    variant = entry.variant
    probe.value = 'door'
    direction.value = 'forward'
    overlay.checked = true
    walk.scrollIntoView()
    await select({ autoplay: true })
    if (document.activeElement === link && !play.disabled) play.focus({ preventScroll: true })
  })
}
$('inspect-evidence').addEventListener('click', (event) => {
  evidence.open = true
  if (receipt) {
    event.preventDefault()
    evidenceSummary.focus()
    evidence.scrollIntoView()
  }
})
$('enter-pilot').addEventListener('click', enterPilot)
$('leave-pilot').addEventListener('click', leavePilot)
repairPilot.addEventListener('click', () => checkPilot({ repair: true }))
resetPilot.addEventListener('click', resetExample)
$('pilot-controls').addEventListener('submit', (event) => {
  event.preventDefault()
  checkPilot()
})
for (const [, input] of pilotFields) input.addEventListener('input', editPilot)
for (const [kind, input] of pilotFiles) input.addEventListener('change', () => {
  const file = input.files[0]
  if (!file) return
  input.value = ''
  $('pilot-example').textContent = 'Check wall exports'
  sources = { ...sources, [kind]: { file, kind: 'local', label: 'Local file' } }
  repairPilot.hidden = true
  showPilotSources()
  editPilot()
})
const resize = new ResizeObserver(() => {
  if (phase !== 'loading' || previewRoutes) render()
})
resize.observe(walk)
resize.observe(plan)

window.doorway = {
  getState() {
    return {
      ready: !!(walkthroughSettings ? pilotStructure : structure) && phase !== 'loading' && phase !== 'error',
      mode: walkthroughSettings ? 'pilot' : 'walkthrough',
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
    if (!this.getState().ready || !renderer || position.length !== 3 || !position.every(Number.isFinite)) {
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
