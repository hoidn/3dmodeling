import { mountScene } from './scene.js'
import { drawElevation, drawPlot, drawStud, fillParts, line, loadPlayer, markContact,
  nearestGap, polar, pose, prepareCanvas, railPosition, rotation, stockOutline, text, verifyBytes } from './player.js'

const $ = (id) => document.getElementById(id)
const { receipts, assets } = JSON.parse($('vent-data').textContent)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const narrowLayout = matchMedia('(max-width: 760px)')
const cache = new Map()
const presets = [...document.querySelectorAll('button[data-angle]')]
const viewNames = ['elevation', 'end-view', 'gap-plot']
const contexts = Object.fromEntries(viewNames.map((name) => [name, $(name).getContext('2d')]))
const shadedCanvas = $('workshop-scene')
const elevation = $('elevation').closest('figure')
let shaded = mountScene(shadedCanvas)
elevation.hidden = Boolean(shaded)
$('wide-view').hidden = !shaded
const names = ['Twin mounts', 'Clear mounts', 'Narrow blank']
const outcomes = {
  'revision-pass': ['Release · revised arm', 'Both inspections passed on the revised export.'],
  'stock-pass': ['Release · stock arm', 'Both inspections passed on the stock export.'],
  'route-exhausted': ['Hold · search exhausted', 'The bounded search found no route within this blank.'],
  'failed-premise': ['Hold · fit premise failed', 'The geometry did not establish the premises for a continuous clearance check.'],
  'stock-quality': ['Hold · stock motion or quality', 'The stock export failed Motion.'],
  'unresolved-clearance': ['Hold · clearance unresolved', 'The measurements did not establish the required gap.'],
  'revision-failed': ['Hold · revision failed', 'An inspection rejected the revised export.'],
}
const labels = { export_stock: 'Build stock', export_revision: 'Build revision', repair: 'Search for a route' }

let receipt = receipts[0]
let variant = 'stock'
let angle = 0
let leg = 'opening'
let model
let stockModel
let lift = 0
let ready = false
let generation = 0
let frame = 0
let playing = false
let paused = false
let showOutline = true
let urls = []

const fit = () => receipt[variant].fit.metrics
const witness = () => fit().contactWitness ?? null
const stopAngle = () => fit().firstContact?.to ?? witness()?.angle ?? null

function bytesFor(digest) {
  return Uint8Array.from(atob(assets[digest]), (char) => char.charCodeAt(0))
}

function load(digest) {
  if (!cache.has(digest)) cache.set(digest, loadPlayer(bytesFor(digest)))
  return cache.get(digest)
}

const canvas = (id) => prepareCanvas($(id), contexts[id])

function drawEnd() {
  const { ctx, width, height } = canvas('end-view')
  if (width <= 26 || height <= 15) return
  const centres = receipt.brief.studs.map(polar)
  const lowest = Math.min(-Math.max(36, receipt.revision ? receipt.brief.blank + 8 : 0),
    ...centres.map(([, h]) => h - 10))
  const highest = 216
  const scale = Math.min((width - 48) / 410, (height - 24) / (highest - lowest))
  const originX = Math.max(50 + 36 * scale, (width - 292 * scale) / 2)
  const originY = (height - (highest - lowest) * scale) / 2 + highest * scale
  const x = (s) => originX + scale * s
  const y = (h) => originY - scale * h
  const hit = witness()
  const atContact = hit && Math.abs(angle - hit.angle) < 1e-6
  line(ctx, 12, originY, width - 12, originY, '#94a596', [4, 4])
  line(ctx, originX, 12, originX, height - 12, '#a9b8aa', [4, 4])
  ctx.save()
  ctx.translate(originX, originY)
  ctx.scale(scale, scale)
  ctx.rotate(-rotation(model))
  if (variant === 'revision' && showOutline) stockOutline(ctx, stockModel.armBounds, scale)
  fillParts(ctx, model.end, ['#a9834c', '#2c5947', '#62472e'])
  ctx.restore()
  centres.forEach(([s, h], index) => {
    const py = y(h)
    const labelY = index === 0 ? height - 13 : 17
    drawStud(ctx, x(s), py, 10 * scale, index, atContact && hit.stud === index, labelY)
  })
  if (atContact) markContact(ctx, hit, x, y)
  const shaftEdge = x(-36)
  line(ctx, shaftEdge, originY, shaftEdge - 11, originY, '#806031')
  text(ctx, 'Shaft', shaftEdge - 15, originY, '#304b3e', 'right')
  $('end-view').setAttribute('aria-label', atContact
    ? 'Crank contact at stud ' + (hit.stud + 1) + ', ' + angle.toFixed(3) + ' degrees'
    : 'Posed crank projection with studs 1 and 2')
}

function plotRange() {
  const gaps = ['stock', 'revision'].flatMap((key) =>
    receipt[key]?.fit.metrics.studs?.flatMap(({ samples }) => samples.map(({ gap }) => gap)) ?? [])
  return [Math.min(-10, ...gaps), Math.max(5, ...gaps)]
}

function gapsAtPose() {
  let nearest = false
  for (const index of [0, 1]) {
    const closest = nearestGap(fit().studs?.[index], angle)
    const label = $('gap-' + index)
    label.textContent = '—'
    if (!closest) continue
    nearest ||= Math.abs(closest.angle - angle) > 1e-8
    label.textContent = (Math.abs(closest.gap) < 0.005 ? '0.00' : closest.gap.toFixed(2)) + ' mm'
  }
  $('gap-note').textContent = nearest ? 'Nearest recorded samples' : 'Recorded samples'
}

function drawPose() {
  if (!ready) return
  pose(model, angle, leg)
  if (stockModel !== model) pose(stockModel, angle, leg)
  lift = railPosition(model).y * 1000
  $('angle').value = angle
  $('angle').setAttribute('aria-valuetext', angle.toFixed(3) + ' degrees, ' + leg)
  $('pose').value = angle.toFixed(2) + '° · ' + leg
  $('lift').textContent = $('scene-lift').textContent = lift.toFixed(0) + ' mm'
  if (shaded) drawShaded()
  else drawElevation(canvas('elevation'), model, lift)
  drawEnd()
  drawPlot(canvas('gap-plot'), fit(), plotRange(), angle)
  $('gap-plot').dataset.angle = angle
  gapsAtPose()
}

function drawShaded() {
  const hit = witness()
  const contact = hit && Math.abs(angle - hit.angle) < 1e-6 ? hit : null
  $('scene-hit').hidden = !contact
  if (contact) $('scene-hit').textContent = 'Stud ' + (contact.stud + 1) + ' contact'
  shadedCanvas.setAttribute('aria-label', contact
    ? 'Shaded vent at contact with stud ' + (contact.stud + 1)
    : 'Shaded vent and fixed roof mounts')
  shaded.draw({
    studs: receipt.brief.studs, witness: contact,
    stockOutline: variant === 'revision' && showOutline ? stockModel.scene : null,
  })
}

function stageCopy() {
  const { metrics, passed, reason } = receipt[variant].fit
  const hit = witness()
  const title = hit ? 'Crank hits the roof mount'
    : passed ? 'The crank clears both mounts'
      : reason === 'violation' ? 'Measured clearance is below 3 mm'
        : 'The required clearance is unproven'
  $('stage-title').textContent = title
  $('stage-caption').textContent = hit
    ? 'Contact witness · Stud ' + (hit.stud + 1) + ' at ' + hit.angle.toFixed(2) + '°. Scrub to inspect the blocked turn.'
    : 'Turn the shaft through 30°. The lower rail rises with the sash.'
  $('angle-label').textContent = hit ? 'Interference scrub' : 'Opening angle'
  const earlier = metrics.earlierUncertain
  $('uncertainty').textContent = earlier
    ? 'Unresolved contact at stud ' + (earlier.stud + 1) + ', ' + earlier.from.toFixed(3) + '°–' +
      earlier.to.toFixed(3) + '°. The shaded interval marks that uncertainty.'
    : '0 mm marks contact. Fit requires at least 3 mm through the full stroke.'
}

function playLabel() {
  if (playing) $('play').textContent = 'Pause'
  else if (paused) $('play').textContent = 'Continue'
  else if (stopAngle() !== null) $('play').textContent = 'Replay to contact'
  else if (reducedMotion.matches) $('play').textContent = angle === 30 ? 'Jump to closed pose' : 'Jump to open pose'
  else $('play').textContent = 'Play opening and return'
}

function pause({ continuation = false } = {}) {
  cancelAnimationFrame(frame)
  playing = false
  paused = continuation
  playLabel()
}

function goTo(value) {
  pause()
  angle = value
  leg = 'opening'
  drawPose()
  playLabel()
}

function applyElapsed(progress) {
  leg = progress <= 30 ? 'opening' : 'return'
  angle = leg === 'opening' ? progress : 60 - progress
  drawPose()
}

function play() {
  if (!ready) return
  if (playing) return pause({ continuation: true })
  const stop = stopAngle()
  const end = stop ?? 60
  if (reducedMotion.matches) {
    applyElapsed(stop ?? (angle === 30 ? 60 : 30))
    pause()
    return
  }
  const from = paused ? (leg === 'opening' ? angle : 60 - angle) : 0
  playing = true
  paused = false
  playLabel()
  const start = performance.now()
  function tick(now) {
    const progress = Math.min(end, from + (now - start) * 30 / 1400)
    applyElapsed(progress)
    if (progress >= end) pause()
    else frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}

function toggleControls(enabled) {
  for (const control of [$('play'), $('angle'), ...presets]) control.disabled = !enabled
}

function revokeDownloads() {
  $('download-links').replaceChildren()
  for (const url of urls) URL.revokeObjectURL(url)
  urls = []
}

function offer(bytes, type, filename, label) {
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  urls.push(url)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.textContent = label
  $('download-links').append(link)
}

async function offerDownloads(current, token) {
  const prefix = 'vent-' + current.runId
  offer(JSON.stringify(current, null, 2), 'application/json', prefix + '.json', 'Download receipt')
  if (!current.releasedSha) return
  try {
    const bytes = bytesFor(current.releasedSha)
    await verifyBytes(bytes, current.releasedSha)
    if (token !== generation) return
    offer(bytes, 'model/gltf-binary', prefix + '.glb', 'Download released GLB')
  } catch {
    if (token === generation) $('download-reason').textContent = 'The release bytes could not be verified in this browser.'
  }
}

function summarizeRoute() {
  const parts = ['Build']
  for (const phase of ['stock', 'revision']) {
    const pair = receipt.steps.filter((step) => step.phase === phase && step.role)
    if (!pair.length) continue
    const result = pair.map(({ role, passed }) => phaseName(role) + (passed ? ' passed' : ' failed')).join(' + ')
    parts.push(phase === 'revision' ? 'Recheck · ' + result : result)
    if (phase === 'stock' && receipt.route) parts.push(receipt.route.found ? 'Repair' : 'Search exhausted')
  }
  const summary = document.createElement('strong')
  summary.textContent = phaseName(receipt.decision)
  $('route-summary').replaceChildren(parts.join(' → ') + ' → ', summary)
}

function setOutcome() {
  const [title, reason] = outcomes[receipt.reason]
  summarizeRoute()
  $('downloads-title').textContent = title
  $('download-run').textContent = 'Run ' + receipt.runId
  $('download-reason').textContent = reason
}

function phaseName(phase) {
  return phase[0].toUpperCase() + phase.slice(1)
}

function stepName(step) {
  return step.role ? phaseName(step.phase) + ' ' + phaseName(step.role) : labels[step.boundary]
}

function makeTimeline() {
  const scale = Math.max(1, ...receipt.steps.map(({ endMs }) => endMs))
  const rows = receipt.steps.map((step, index) => {
    const row = document.createElement('button')
    const track = document.createElement('span')
    const bar = document.createElement('span')
    const time = document.createElement('span')
    row.type = 'button'
    row.dataset.step = index
    row.dataset.check = step.role ?? ''
    row.className = 'step'
    row.textContent = stepName(step)
    track.className = 'time'
    track.setAttribute('aria-hidden', 'true')
    time.className = 'time-text'
    if (step.startMs !== null) {
      bar.className = 'timing-bar'
      bar.style.left = 100 * step.startMs / scale + '%'
      bar.style.width = 100 * (step.endMs - step.startMs) / scale + '%'
      track.append(bar)
      time.textContent = (step.endMs / 1000).toFixed(2) + ' s'
    } else time.textContent = 'Untimed'
    row.append(track, time)
    row.addEventListener('click', () => chooseStep(step))
    return row
  })
  $('timeline').replaceChildren(...rows)
  $('decision').textContent = phaseName(receipt.decision) + ' · pure decision'
}

function codeLocation(line, column) {
  const location = 'workflows/vent/vent.orc:' + line + ':' + column
  $('trace-location').textContent = location
  const source = $('source-code')
  const target = source.children[line - 1]
  const selected = source.querySelector('[aria-current]')
  if (selected) {
    selected.removeAttribute('aria-current')
    selected.textContent = selected.textContent
  }
  const content = target.textContent
  const mark = document.createElement('mark')
  mark.textContent = content[column - 1]
  target.replaceChildren(content.slice(0, column - 1), mark, content.slice(column))
  target.setAttribute('aria-current', 'true')
  $('source-scroll').scrollTop = target.offsetTop - source.offsetTop - 50
}

function setSource() {
  const lines = receipt.source.split('\n')
  $('source-code').replaceChildren(...lines.map((line, index) => {
    const row = document.createElement('span')
    row.dataset.line = index + 1
    row.textContent = line || ' '
    return row
  }))
}

function resultText(step) {
  if (step.boundary === 'repair') {
    const { found, explored, margin, settings: { stateLimit, edgeChecks, edgeCheckLimit } } = receipt.route
    const result = found ? 'Route found · margin ' + margin.toFixed(2) + ' mm' : 'Search exhausted'
    return result + ' · ' + explored + '/' + stateLimit + ' explored states · ' + edgeChecks + '/' + edgeCheckLimit + ' edge checks'
  }
  if (!step.role) return 'Export written'
  const { passed, reason, metrics } = receipt[step.phase][step.role]
  const summary = (passed ? 'Pass' : 'Rejected') + ' · ' + reason
  if (step.role === 'fit' && metrics.studs) {
    return summary + ' · lowest continuous bound ' + Math.min(...metrics.studs.map(({ lower }) => lower)).toFixed(2) + ' mm'
  }
  if (step.role === 'motion' && metrics.storedTriangles != null) {
    return summary + ' · ' + metrics.storedTriangles.toLocaleString() + ' stored triangles'
  }
  return summary
}

function setDetails(entries) {
  $('trace-detail').replaceChildren(...entries.flatMap(([term, value]) => {
    const dt = document.createElement('dt')
    const dd = document.createElement('dd')
    dt.textContent = term
    dd.textContent = value
    return [dt, dd]
  }))
}

function showTrace(step) {
  $('decision').setAttribute('aria-pressed', String(!step))
  for (const [index, row] of [...$('timeline').children].entries()) {
    row.setAttribute('aria-pressed', String(receipt.steps[index] === step))
  }
  if (!step) {
    const form = receipt.decision === 'hold'
      ? `(hold history "${receipt.reason}")`
      : `(record-update history :decision "release" :reason "${receipt.reason}"`
    const lines = receipt.source.split('\n')
    const index = lines.findIndex((line) => line.includes(form))
    codeLocation(index + 1, lines[index].indexOf(form) + 1)
    setDetails([['Kind', 'Pure decision'], ['Outcome', outcomes[receipt.reason].join(' · ')],
      ['Selected GLB', receipt.releasedSha ?? 'Withheld'], ['Program', receipt.programDigest]])
    return
  }
  codeLocation(step.line, step.column)
  const timings = step.startMs === null ? 'Unavailable' : step.startMs + '–' + step.endMs + ' ms'
  setDetails([
    ['Command', step.boundary],
    ['Phase', phaseName(step.phase)],
    ['Attempt ' + step.attempt, timings],
    ['Result', resultText(step)],
    ['Result digest', step.resultDigest],
    ['Artifact digest', step.artifactDigest],
    ...Object.entries(step.inputDigests).filter(([, digest]) => digest)
      .map(([name, digest]) => [phaseName(name) + ' input', digest]),
  ])
}

async function select(current, chosen, { reset = false, step } = {}) {
  const token = ++generation
  const changedRun = receipt !== current
  revokeDownloads()
  ready = false
  shaded?.setAsset(null)
  $('scene-hit').hidden = true
  toggleControls(false)
  for (const id of viewNames) {
    const { ctx, width, height } = canvas(id)
    ctx.clearRect(0, 0, width, height)
  }
  for (const id of ['lift', 'scene-lift', 'gap-0', 'gap-1']) $(id).textContent = '—'
  receipt = current
  variant = chosen
  pause()
  if (reset) {
    leg = 'opening'
    angle = stopAngle() ?? 0
  }
  $('stock').setAttribute('aria-pressed', String(chosen === 'stock'))
  $('revision').setAttribute('aria-pressed', String(chosen === 'revision'))
  $('revision').hidden = !receipt.revision
  $('outline-label').hidden = chosen !== 'revision'
  stageCopy()
  setOutcome()
  if (reset || changedRun) {
    setSource()
    makeTimeline()
  }
  showTrace(step ?? receipt.steps.find(({ phase, role }) => phase === variant && role === 'fit'))
  await installPlayers(current, chosen, token)
}

async function installPlayers(current, chosen, token) {
  try {
    const choice = await Promise.all([load(current[chosen].sha), load(current.stock.sha)])
    if (token !== generation) return
    model = choice[0]
    stockModel = choice[1]
    shaded?.setAsset(model.scene)
    ready = true
    toggleControls(true)
    drawPose()
    void offerDownloads(current, token)
  } catch (error) {
    if (token !== generation) return
    $('stage-title').textContent = 'The recorded model could not be opened'
    $('stage-caption').textContent = error.message
  }
}

function chooseStep(step) {
  const chosen = step.phase === 'revision' ? 'revision' : 'stock'
  if (chosen !== variant) void select(receipt, chosen, { step })
  else showTrace(step)
}

receipts.forEach((item, index) => {
  const label = receipts.length === 1 ? 'Recorded installation' : names[index]
  $('installation').add(new Option(label, index))
})
$('installation').addEventListener('change', ({ target }) => {
  void select(receipts[Number(target.value)], 'stock', { reset: true })
})
$('stock').addEventListener('click', () => {
  if (variant !== 'stock') void select(receipt, 'stock')
})
$('revision').addEventListener('click', () => {
  if (variant !== 'revision') void select(receipt, 'revision')
})
$('decision').addEventListener('click', () => showTrace(null))
$('outline').addEventListener('change', ({ target }) => {
  showOutline = target.checked
  drawPose()
})
$('angle').addEventListener('input', ({ target }) => goTo(target.valueAsNumber))
$('play').addEventListener('click', play)
for (const button of presets) button.addEventListener('click', () => goTo(Number(button.dataset.angle)))
$('camera-reset').addEventListener('click', () => shaded?.reset())
shadedCanvas.addEventListener('webglcontextlost', () => {
  shaded?.dispose()
  shaded = null
  $('wide-view').hidden = true
  elevation.hidden = false
  drawPose()
})
const observer = new ResizeObserver(drawPose)
for (const id of viewNames) observer.observe($(id))
observer.observe(shadedCanvas)
reducedMotion.addEventListener('change', () => pause())
window.ventWorkshop = {
  getState: () => ({
    ready, runId: receipt.runId, variant, angle, leg, playing, lift,
    shaft: model?.shaft.quaternion.toArray(),
  }),
}
function placeSummary() {
  const before = narrowLayout.matches ? $('recording') : document.querySelector('.workbench')
  before.before($('route-summary'))
}

narrowLayout.addEventListener('change', placeSummary)
placeSummary()
void select(receipt, 'stock', { reset: true })
