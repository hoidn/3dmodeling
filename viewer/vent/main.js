import { AnimationMixer, LoopOnce, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mountScene } from './scene.js'

const $ = (id) => document.getElementById(id)
const { receipts, assets } = JSON.parse($('vent-data').textContent)
const loader = new GLTFLoader()
const radians = Math.PI / 180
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
  if (!cache.has(digest)) cache.set(digest, loadPlayer(digest))
  return cache.get(digest)
}

async function loadPlayer(digest) {
  const { scene, animations: [clip] } = await loader.parseAsync(bytesFor(digest).buffer, '')
  scene.updateMatrixWorld(true)
  const mixer = new AnimationMixer(scene)
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  const rail = scene.getObjectByName('Rail')
  const arm = scene.getObjectByName('Arm')
  rail.geometry.computeBoundingBox()
  arm.geometry.computeBoundingBox()
  return {
    scene, mixer, action, rail,
    railCentre: rail.geometry.boundingBox.getCenter(new Vector3()),
    shaft: scene.getObjectByName('Shaft'),
    armBounds: arm.geometry.boundingBox,
    end: project(scene, ['Hub', 'Arm', 'Grip']),
    moving: project(scene, ['Sash', 'Glass', 'Rail']),
    fixed: project(scene, ['Frame', 'BearingR']),
  }
}

function project(scene, parts) {
  return parts.map((name) => {
    const mesh = scene.getObjectByName(name)
    const { geometry, matrixWorld } = mesh
    const { position } = geometry.attributes
    const vertices = Array.from({ length: position.count }, (_, i) => {
      const point = new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrixWorld)
      return [-point.z * 1000, -point.y * 1000]
    })
    const { array } = geometry.index
    const path = new Path2D()
    for (let i = 0; i < array.length; i += 3) {
      const [a, b, c] = [array[i], array[i + 1], array[i + 2]].map((index) => vertices[index])
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      path.moveTo(...a)
      path.lineTo(...(area < 0 ? c : b))
      path.lineTo(...(area < 0 ? b : c))
      path.closePath()
    }
    return path
  })
}

function pose(player) {
  const time = leg === 'opening' ? angle / 30 : 2 - angle / 30
  player.action.paused = false
  player.action.enabled = true
  player.mixer.setTime(time)
  player.scene.updateMatrixWorld(true)
}

function canvas(id) {
  const element = $(id)
  const { width, height } = element.getBoundingClientRect()
  const dpr = window.devicePixelRatio
  if (element.width !== Math.round(width * dpr)) element.width = Math.round(width * dpr)
  if (element.height !== Math.round(height * dpr)) element.height = Math.round(height * dpr)
  const ctx = contexts[id]
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.font = '12px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  return { ctx, width, height }
}

function line(ctx, startX, startY, endX, endY, color, dash = []) {
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.setLineDash(dash)
  ctx.beginPath()
  ctx.moveTo(startX, startY)
  ctx.lineTo(endX, endY)
  ctx.stroke()
  ctx.setLineDash([])
}

function text(ctx, value, x, y, color = '#304b3e', align = 'left') {
  ctx.textAlign = align
  ctx.fillStyle = color
  ctx.fillText(value, x, y)
}

function disc(ctx, x, y, radius, fill, edge) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, 2 * Math.PI)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = edge
  ctx.stroke()
}

function fillParts(ctx, parts, colors) {
  parts.forEach((path, i) => {
    ctx.fillStyle = colors[i]
    ctx.fill(path)
  })
}

function stockOutline(ctx, bounds, scale) {
  const { min, max } = bounds
  ctx.strokeStyle = '#987642'
  ctx.setLineDash([3 / scale, 2 / scale])
  ctx.lineWidth = 1 / scale
  ctx.strokeRect(-max.z * 1000, -max.y * 1000, (max.z - min.z) * 1000, (max.y - min.y) * 1000)
  ctx.setLineDash([])
}

function rotation(player) {
  const { x, w } = player.shaft.quaternion
  return 2 * Math.atan2(x, w)
}

function railPosition() {
  return model.railCentre.clone().applyMatrix4(model.rail.matrixWorld)
}

function drawElevation() {
  const { ctx, width, height } = canvas('elevation')
  if (width <= 54 || height <= 59) return
  const scale = Math.min((width - 54) / 920, (height - 36) / 565)
  const originX = (width - 800 * scale) / 2
  const originY = (height - 565 * scale) / 2 + 430 * scale - 3
  for (let x = 0; x <= 800; x += 100) {
    line(ctx, originX + x * scale, 18, originX + x * scale, originY + 18, '#bacbbb', [2, 5])
  }
  line(ctx, 16, originY, width - 16, originY, '#799385', [4, 4])
  ctx.save()
  ctx.translate(originX, originY)
  ctx.scale(scale, scale)
  fillParts(ctx, model.fixed, ['#456252', '#9e723c'])
  ctx.rotate(-rotation(model))
  fillParts(ctx, model.moving, ['#335b48', '#9bbfb0', '#294b3e'])
  ctx.restore()
  const rail = railPosition()
  const railX = originX - rail.z * 1000 * scale
  const railY = originY - lift * scale
  line(ctx, railX, railY, railX, originY, '#8f6938', [4, 3])
  disc(ctx, railX, railY, 3, '#f9e5b1', '#6f542f')
  disc(ctx, originX, originY, 4, '#e9d5a8', '#7d6036')
  line(ctx, originX - 8, originY - 8, originX - 23, originY - 34, '#5d7467')
  text(ctx, 'Hinge', originX - 23, originY - 44, '#304b3e', 'center')
  if (railY > 54) {
    line(ctx, railX, railY - 10, railX, railY - 30, '#5d7467')
    text(ctx, 'Lower rail', Math.min(width - 17, railX + 24), railY - 39, '#304b3e', 'right')
  } else {
    line(ctx, railX + 12, railY + 6, railX + 18, railY + 15, '#5d7467')
    text(ctx, 'Lower rail', railX + 18, railY + 23)
  }
  line(ctx, 19, height - 14, 19 + 200 * scale, height - 14, '#5d7467')
  text(ctx, '200 mm', 23 + 200 * scale, height - 14, '#4c6055')
  text(ctx, 'Closed roof plane', width - 18, height - 14, '#4c6055', 'right')
}

function polar(stud) {
  return [stud.radius * Math.cos(stud.angle * radians), stud.radius * Math.sin(stud.angle * radians)]
}

function drawStud(ctx, x, y, radius, index, hit, labelY) {
  const color = hit ? '#a53526' : '#8a6839'
  disc(ctx, x, y, radius, hit ? '#f2c9b7' : '#dac59b', color)
  ctx.save()
  ctx.clip()
  for (let delta = -2 * radius; delta < 2 * radius; delta += 4) {
    line(ctx, x - radius, y + delta, x + radius, y + delta - 2 * radius, color)
  }
  ctx.restore()
  if (!hit) {
    const side = Math.sign(labelY - y)
    line(ctx, x, y + radius * side, x, labelY - 8 * side, color)
    text(ctx, 'Stud ' + (index + 1), x, labelY, color, 'center')
  }
}

function markContact(ctx, hit, x, y) {
  const [s, h] = hit.point
  const theta = hit.angle * radians
  const px = x(s * Math.cos(theta) - h * Math.sin(theta))
  const py = y(h * Math.cos(theta) + s * Math.sin(theta))
  disc(ctx, px, py, 8, '#fff1e0aa', '#a53526')
  line(ctx, px - 11, py, px + 11, py, '#a53526')
  line(ctx, px, py - 11, px, py + 11, '#a53526')
  const labelY = py - 22
  line(ctx, px, py - 9, px, labelY + 8, '#a53526')
  text(ctx, 'Stud ' + (hit.stud + 1) + ' contact', px, labelY, '#a53526', 'center')
}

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

function plotSamples(ctx, samples, x, y, index) {
  ctx.beginPath()
  for (const [i, { angle: poseAngle, gap }] of samples.entries()) {
    if (i === 0) ctx.moveTo(x(poseAngle), y(gap))
    else ctx.lineTo(x(poseAngle), y(gap))
  }
  ctx.strokeStyle = index === 0 ? '#315e4b' : '#936b35'
  ctx.lineWidth = 1.8
  ctx.setLineDash(index === 0 ? [] : [4, 3])
  ctx.stroke()
  ctx.setLineDash([])
}

function shadeUncertainty(ctx, x, top, bottom) {
  const interval = fit().earlierUncertain
  if (!interval) return
  const left = x(interval.from)
  const width = Math.max(x(interval.to) - left, 2)
  ctx.fillStyle = '#dbc39c'
  ctx.fillRect(left, top, width, bottom - top)
}

function drawPlot() {
  const { ctx, width, height } = canvas('gap-plot')
  const margin = 60, top = 10, bottom = height - 27
  const [min, max] = plotRange()
  const x = (degrees) => margin + (width - margin - 20) * degrees / 30
  const y = (gap) => bottom - (gap - min) / (max - min) * (bottom - top)
  shadeUncertainty(ctx, x, top, bottom)
  line(ctx, margin, bottom, width - 20, bottom, '#97a69a')
  line(ctx, margin, y(0), width - 20, y(0), '#a53526')
  line(ctx, margin, y(3), width - 20, y(3), '#987642', [5, 3])
  text(ctx, '0 mm', margin - 7, y(0) + 6, '#a53526', 'right')
  text(ctx, '3 mm', margin - 7, y(3) - 6, '#7e5927', 'right')
  for (const degrees of [0, 15, 30]) text(ctx, degrees + '°', x(degrees), bottom + 15, '#304b3e', 'center')
  fit().studs?.forEach(({ samples }, index) => plotSamples(ctx, samples, x, y, index))
  line(ctx, x(angle), top, x(angle), bottom, '#1a3027', [3, 3])
  $('gap-plot').dataset.angle = angle
}

function gapsAtPose() {
  let nearest = false
  for (const index of [0, 1]) {
    const samples = fit().studs?.[index]?.samples ?? []
    const closest = samples.reduce((best, sample) =>
      !best || Math.abs(sample.angle - angle) < Math.abs(best.angle - angle) ? sample : best, null)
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
  pose(model)
  if (stockModel !== model) pose(stockModel)
  lift = railPosition().y * 1000
  $('angle').value = angle
  $('angle').setAttribute('aria-valuetext', angle.toFixed(3) + ' degrees, ' + leg)
  $('pose').value = angle.toFixed(2) + '° · ' + leg
  $('lift').textContent = $('scene-lift').textContent = lift.toFixed(0) + ' mm'
  if (shaded) drawShaded()
  else drawElevation()
  drawEnd()
  drawPlot()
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
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    const actual = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
    if (token !== generation) return
    if (actual !== current.releasedSha) throw new Error('Digest mismatch')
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
