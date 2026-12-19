import { mountScene } from '../vent/scene.js'
import { disc, drawElevation, drawPlot, fillParts, line, loadPlayer, nearestGap, polar, pose,
  prepareCanvas, railPosition, rotation, text, verifyBytes } from '../vent/player.js'

const $ = (id) => document.getElementById(id)
const { receipt, assets } = JSON.parse($('shared-data').textContent)
const { rounds, steps, request, retained, usage } = receipt
const roofs = ['east', 'west']
const labels = { east: 'East', west: 'West', motion: 'Motion', stock: 'Stock', first: 'First design', revision: 'Revision' }
const briefs = Object.fromEntries(roofs.map((roof, index) => [roof, receipt.briefs[index]]))
const reasons = {
  approved: 'Both roofs cleared. The recording operator approved the part.',
  'operator-hold': 'Both roofs cleared. The recording operator held the part.',
  'invalid-proposal': 'The proposal failed the input checks for point count, order, coordinates or blank limits.',
  'unformable-arm': 'The submitted points could not form an arm under the workshop rules.',
  'revision-exhausted': 'The revision still failed the required clearance.',
  'motion-failed': 'Motion rejected this export.',
  'failed-premise': 'A site check could not establish its clearance premises.',
  'unresolved-clearance': 'The site checks did not establish the required clearance.',
  cancelled: 'The release request was cancelled.',
  expired: 'The release request expired without an answer.',
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const players = new Map()
const canvases = ['elevation', ...roofs.flatMap((roof) => [roof + '-end', roof + '-plot'])]
const contexts = Object.fromEntries(canvases.map((id) => [id, $(id).getContext('2d')]))
const range = rounds.flatMap((round) => roofs.flatMap((roof) =>
  (round[roof].metrics.studs ?? []).flatMap(({ samples }) => samples.map(({ gap }) => gap))))
const gapRange = [Math.min(-10, ...range), Math.max(5, ...range)]
const bytesFor = (sha) => Uint8Array.from(atob(assets[sha]), (char) => char.charCodeAt(0))
const formatAngle = (value) => value.toFixed(2) + '°'
const witnessAt = (round, roof) => round[roof].metrics.contactWitness
const formatPoints = (points) => points.map(({ s, h }) => '(' + s + ', ' + h + ')').join('  ')
const usd = (cost) => cost === null ? 'Unavailable' : 'USD ' + cost.toFixed(8).replace(/0{1,6}$/, '')

let selected = rounds[0]
let roof = 'east'
let angle = witnessAt(selected, roof)?.angle ?? 0
let leg = 'opening'
let lift = 0
let model
let modelSha
let generation = 0
let frame = 0
let playing = false
let paused = false
let glbUrl
let shaded = mountScene($('shaded'))

function surface(id) {
  return prepareCanvas($(id), contexts[id])
}

function displayMode() {
  $('shaded').hidden = $('camera').hidden = !shaded
  $('elevation').hidden = Boolean(shaded)
}

function contact(site) {
  const hit = witnessAt(selected, site)
  return hit && Math.abs(angle - hit.angle) < 1e-6 ? hit : null
}

function drawMount(ctx, cx, cy, radius, index, hit) {
  disc(ctx, cx, cy, radius, hit ? '#f3b8a3' : '#ddcc9f', hit ? '#963321' : '#806037')
  if (hit) {
    line(ctx, cx - radius - 5, cy, cx + radius + 5, cy, '#963321')
    line(ctx, cx, cy - radius - 5, cx, cy + radius + 5, '#963321')
  }
  text(ctx, index === 0 ? 'I' : 'O', cx, cy + (index === 0 ? 15 : -15), hit ? '#963321' : '#5f482b', 'center')
}

function drawEnd(site, view, scale) {
  const { ctx, width, height } = view
  const x = (s) => (width - 290 * scale) / 2 + s * scale
  const y = (h) => (height + 151 * scale) / 2 - h * scale
  line(ctx, 8, y(0), width - 8, y(0), '#94a596', [4, 4])
  line(ctx, x(0), 8, x(0), height - 8, '#94a596', [4, 4])
  ctx.save()
  ctx.translate(x(0), y(0))
  ctx.scale(scale, scale)
  ctx.rotate(-rotation(model))
  fillParts(ctx, model.end, ['#a9834c', '#2c5947', '#62472e'])
  ctx.restore()
  const hit = contact(site)
  briefs[site].studs.map(polar).forEach(([s, h], index) => drawMount(ctx, x(s), y(h), 10 * scale, index, hit?.stud === index))
  line(ctx, 9, height - 11, 9 + 50 * scale, height - 11, '#47655a')
  text(ctx, '50 mm', 13 + 50 * scale, height - 11)
  const element = $(site + '-end')
  element.dataset.angle = angle
  element.dataset.scale = scale
  element.setAttribute('aria-label', labels[site] + ' crank end view at ' + formatAngle(angle) +
    (hit ? ' with ' + (hit.stud === 0 ? 'inner' : 'outer') + ' stud contact' : ''))
}

function gapReading(site) {
  const { metrics } = selected[site]
  const gaps = (metrics.studs ?? []).map((stud, index) => {
    const sample = nearestGap(stud, angle)
    if (!sample) return null
    return (index === 0 ? 'I ' : 'O ') + sample.gap.toFixed(2) + ' mm @ ' + formatAngle(sample.angle)
  }).filter(Boolean)
  $(site + '-readings').textContent = gaps.length ? 'Nearest samples · ' + gaps.join(' / ') : 'Gap samples unavailable'
}

function drawProjections() {
  const views = roofs.map((site) => surface(site + '-end'))
  const scale = Math.min(...views.map(({ width, height }) => Math.min((width - 24) / 402, (height - 27) / 292)))
  if (scale <= 0) return
  for (const [index, site] of roofs.entries()) {
    drawEnd(site, views[index], scale)
    drawPlot(surface(site + '-plot'), selected[site].metrics, gapRange, angle)
    $(site + '-plot').dataset.angle = angle
    gapReading(site)
  }
}

function draw() {
  if (!model || modelSha !== selected.sha) return
  pose(model, angle, leg)
  lift = railPosition(model).y * 1000
  $('angle').value = angle
  $('angle').setAttribute('aria-valuetext', formatAngle(angle) + ', ' + leg)
  $('pose').value = formatAngle(angle) + ' · ' + leg
  $('lift').textContent = lift.toFixed(0) + ' mm'
  const hit = contact(roof)
  const marker = hit ? (hit.stud === 0 ? 'Inner' : 'Outer') + ' stud contact' : ''
  $('contact').textContent = marker
  $('shaded').setAttribute('aria-label', labels[roof] + ' shaded vent at ' + formatAngle(angle) + (marker ? ', ' + marker : ''))
  if (shaded) shaded.draw({ studs: briefs[roof].studs, witness: hit })
  else drawElevation(surface('elevation'), model, lift)
  drawProjections()
}

function verdict(check) {
  if (check.passed) return 'Pass'
  if (check.reason === 'violation') return 'Below 3 mm'
  return 'Rejected'
}

function stage() {
  $('wide-roof').textContent = labels[roof] + ' roof'
  for (const button of document.querySelectorAll('[data-roof]')) {
    button.setAttribute('aria-pressed', String(button.dataset.roof === roof))
  }
  for (const button of $('shapes').children) {
    button.setAttribute('aria-pressed', String(button.dataset.round === selected.round))
  }
  for (const site of roofs) {
    const check = selected[site]
    $(site + '-verdict').textContent = verdict(check)
    $(site + '-panel').dataset.passed = check.passed
  }
  const open = (selected.motion.metrics.poses ?? []).find(({ angle }) => angle === 30)
  $('measured-lift').textContent = open ? open.lift.toFixed(0) + ' mm measured at 30°' : ''
  const failures = roofs.filter((site) => !selected[site].passed).map((site) => labels[site])
  $('pose-note').textContent = failures.length
    ? 'Inspection only. Scrubbing can pass through interference on ' + failures.join(' and ') + '.'
    : 'Both site checks pass. The shared clip opens to 30° and returns.'
}

function setPlayLabel() {
  if (playing) $('play').textContent = 'Pause'
  else if (paused) $('play').textContent = 'Continue'
  else if (witnessAt(selected, roof)) $('play').textContent = 'Replay to contact'
  else if (reduced.matches) $('play').textContent = angle === 30 ? 'Jump to closed pose' : 'Jump to open pose'
  else $('play').textContent = 'Play opening and return'
}

function pause(continuation = false) {
  cancelAnimationFrame(frame)
  playing = false
  paused = continuation
  setPlayLabel()
}

function goTo(value) {
  angle = value
  leg = 'opening'
  pause()
  draw()
}

function applyTravel(travel) {
  leg = travel <= 30 ? 'opening' : 'return'
  angle = leg === 'opening' ? travel : 60 - travel
  draw()
}

function play() {
  if (!model) return
  if (playing) return pause(true)
  const stop = witnessAt(selected, roof)?.angle
  if (reduced.matches) {
    applyTravel(stop ?? (angle === 30 ? 60 : 30))
    return pause()
  }
  const end = stop ?? 60
  const from = paused ? (leg === 'opening' ? angle : 60 - angle) : 0
  const start = performance.now()
  playing = true
  paused = false
  let showedOpen = from >= 30
  setPlayLabel()
  function tick(now) {
    const progress = Math.min(end, from + (now - start) * 30 / 1400)
    const travel = !showedOpen && progress >= 30 ? 30 : progress
    if (travel >= 30) showedOpen = true
    applyTravel(travel)
    if (travel === end) pause()
    else frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}

function clearGlb() {
  $('glb-download').hidden = true
  $('glb-download').removeAttribute('href')
  if (glbUrl) URL.revokeObjectURL(glbUrl)
  glbUrl = null
  $('download-error').textContent = ''
}

async function offerGlb(token) {
  if (receipt.releasedSha !== selected.sha || selected !== rounds.at(-1)) return
  try {
    const bytes = bytesFor(receipt.releasedSha)
    await verifyBytes(bytes, receipt.releasedSha)
    if (token !== generation) return
    glbUrl = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }))
    $('glb-download').href = glbUrl
    $('glb-download').hidden = false
  } catch {
    if (token === generation) $('download-error').textContent = 'The browser could not verify the released GLB.'
  }
}

function load(digest) {
  if (!players.has(digest)) {
    players.set(digest, loadPlayer(bytesFor(digest)).catch((error) => {
      players.delete(digest)
      throw error
    }))
  }
  return players.get(digest)
}

async function select(round, site = roof, jump = false) {
  const token = ++generation
  clearGlb()
  selected = round
  roof = site
  if (jump) {
    angle = witnessAt(round, site)?.angle ?? 0
    leg = 'opening'
  }
  pause()
  stage()
  const changingAsset = modelSha !== round.sha
  if (changingAsset) clearPose()
  try {
    const next = changingAsset ? await load(round.sha) : model
    if (token !== generation) return
    model = next
    modelSha = round.sha
    shaded?.setAsset(model.scene)
    $('angle').disabled = $('play').disabled = false
    draw()
    void offerGlb(token)
  } catch {
    if (token === generation) $('pose-note').textContent = 'The recorded vent could not be opened.'
  }
}

function clearPose() {
  $('angle').disabled = $('play').disabled = true
  $('pose').value = formatAngle(angle) + ' · ' + leg
  $('contact').textContent = $('lift').textContent = ''
  for (const site of roofs) $(site + '-readings').textContent = ''
  for (const id of canvases) surface(id)
  shaded?.setAsset(null)
}

function element(tag, value, className) {
  const node = document.createElement(tag)
  if (value) node.textContent = value
  if (className) node.className = className
  return node
}

function outcome() {
  const revised = steps.some(({ kind, round }) => kind === 'provider' && round === 'revision')
  const delivered = receipt.decision === 'release'
  $('decision').textContent = delivered ? 'Release recorded' : 'Hold recorded'
  $('decision-summary').textContent = reasons[receipt.reason] ?? receipt.reason
  const path = ['Stock checks']
  if (usage.attempts) path.push('Design')
  if (revised) path.push('Revision')
  if (request) path.push('Pause', 'Resume')
  path.push(delivered ? 'Release' : 'Hold')
  $('recording-jump').textContent = path.join(' → ')
  $('provenance').textContent = usage.synthetic ? 'Stand-in recording · synthetic metering' : 'Live recording'
  $('run-model').textContent = usage.requestedModel + ' · ' + usage.effort + ' effort · ' +
    usage.attempts + (usage.attempts === 1 ? ' recorded start' : ' recorded starts')
  $('retained-link').hidden = !retained.length
  $('retained-link').textContent = retained.length === 1 ? '1 designer commit kept ↓' : retained.length + ' designer commits kept ↓'
  $('run-id').textContent = receipt.runId
  $('receipt-download').href = URL.createObjectURL(new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }))
  $('receipt-download').download = 'shared-crank-' + receipt.runId + '.json'
  $('glb-download').download = 'shared-crank-' + receipt.runId + '.glb'
}

function panelDetail(row, step) {
  const entries = [
    ['Effect', step.kind], ['Round', labels[step.round]], ['Role', step.role],
    ['Attempt', step.attempt],
    ['Elapsed interval', step.startMs === null ? 'Unavailable' : step.startMs + '–' + step.endMs + ' ms'],
    ['Input SHA-256', step.inputDigest],
    ['Result SHA-256', step.resultDigest], ['Artifact SHA-256', step.artifactDigest], ['Result', step.reason],
  ]
  if (step.points) entries.push(['Submitted points (s, h) in mm', formatPoints(step.points)])
  if (step.kind === 'request_input') {
    entries.push(['Request SHA-256', request.requestDigest], ['Question SHA-256', request.questionDigest],
      ['Deadline (UTC)', new Date(request.deadline * 1000).toISOString()])
    for (const [index, name] of ['GLB', 'East measurement', 'West measurement', 'Motion measurement'].entries()) {
      entries.push([name + ' SHA-256', request.shownHashes[index]])
    }
  }
  showDetail(row, step, entries)
}

function showDetail(row, step, entries) {
  for (const item of $('timeline').querySelectorAll('button[data-step]')) item.setAttribute('aria-pressed', String(item === row))
  $('evidence').replaceChildren(...entries.filter(([, value]) => value !== null).flatMap(([key, value]) =>
    [element('dt', key), element('dd', value)]))
  $('source-location').textContent = 'shared.orc:' + step.line + ':' + step.column
  const lines = receipt.source.split('\n')
  const code = $('source-code')
  code.replaceChildren(...lines.map((lineText, index) => {
    const line = element('span', lineText || ' ')
    if (index === step.line - 1) {
      line.setAttribute('aria-current', 'true')
      line.replaceChildren(lineText.slice(0, step.column - 1), element('mark', lineText[step.column - 1]),
        lineText.slice(step.column))
    }
    return line
  }))
  const detail = $('detail-title').closest('section')
  row.after(detail)
  detail.hidden = false
  scrollSource()
}

function scrollSource() {
  const current = $('source-code').querySelector('[aria-current="true"]')
  if (current) $('source-scroll').scrollTop = current.offsetTop - $('source-code').offsetTop - 35
}

function stepButton(step, title, detail) {
  const button = element('button', '', 'step')
  button.type = 'button'
  button.dataset.step = steps.indexOf(step)
  button.setAttribute('aria-pressed', 'false')
  button.append(element('span', title), element('small', detail))
  button.addEventListener('click', () => {
    pause()
    panelDetail(button, step)
  })
  return button
}

function event(title, detail) {
  const node = element('div', '', 'event')
  node.append(element('strong', title), element('span', detail))
  return node
}

function inspectGroup(round) {
  const stepRows = steps.filter(({ kind, round: name }) => kind === 'inspect' && name === round.round)
  const group = element('section', '', 'round')
  group.dataset.group = round.round
  const header = element('header', '', 'round-head')
  header.append(element('strong', labels[round.round] + ' · parallel checks'), element('span', round.sha.slice(0, 12), 'fingerprint'))
  header.lastChild.title = round.sha
  group.append(header)
  const timed = stepRows.every(({ startMs, endMs }) => startMs !== null && endMs !== null)
  const begin = Math.min(...stepRows.map(({ startMs }) => startMs))
  const end = Math.max(...stepRows.map(({ endMs }) => endMs))
  for (const step of stepRows) group.append(inspectRow(step, round[step.role], timed, begin, end))
  const overlap = Math.min(...stepRows.map(({ endMs }) => endMs)) - Math.max(...stepRows.map(({ startMs }) => startMs))
  const timing = !timed ? 'Timing unavailable'
    : overlap > 0 ? overlap.toFixed(0) + ' ms observed three-way overlap' : 'No observed three-way overlap'
  group.append(element('p', timing, 'concurrency'))
  return group
}

function inspectRow(step, check, timed, begin, end) {
  const suffix = step.role === 'motion' ? '' : ' Fit'
  const row = stepButton(step, labels[step.role] + suffix, verdict(check))
  if (timed && end > begin) {
    const track = element('span', '', 'track')
    track.setAttribute('aria-hidden', 'true')
    const bar = element('i', '', 'bar')
    bar.style.left = (100 * (step.startMs - begin) / (end - begin)) + '%'
    bar.style.width = (100 * (step.endMs - step.startMs) / (end - begin)) + '%'
    track.append(bar)
    row.lastChild.before(track)
  }
  return row
}

function appendHost(node, step) {
  node.append(event('Run suspended', 'Approval requested'))
  const resumed = event('Same run resumed', 'Zero provider cap')
  if (request.variant === 'EXPIRED') {
    node.append(resumed, stepButton(step, 'Approval request expired', 'Runtime'))
    return
  }
  const reply = request.value ?? request.variant
  node.append(stepButton(step, 'Recording operator · ' + reply, 'Host reply'), resumed)
}

function appendEffect(node, step) {
  const titles = {
    stock: 'Build the stock vent',
    attest: 'Match the three checks',
    provider: step.round === 'first' ? 'Designer submits an arm' : 'Designer submits a revision',
    form: step.round === 'first' ? 'Form the submitted arm' : 'Form the revision',
  }
  const state = step.kind === 'form' && step.reason ? 'Rejected' : 'Effect'
  node.append(stepButton(step, titles[step.kind], state))
  if (step.kind === 'provider') {
    node.append(element('p', '(s, h) mm · ' + formatPoints(step.points), 'submission'))
  }
}

function timeline() {
  const node = $('timeline')
  const seen = new Set()
  for (const step of steps) {
    if (step.kind === 'request_input') appendHost(node, step)
    else if (step.kind !== 'inspect') appendEffect(node, step)
    else if (!seen.has(step.round)) {
      seen.add(step.round)
      node.append(inspectGroup(rounds.find(({ round }) => round === step.round)))
    }
  }
  const label = receipt.decision === 'release' ? 'Release selected' : 'Part withheld'
  node.append(event(label, 'Recorded outcome'))
}

function retainedRows() {
  $('retained').hidden = retained.length === 0
  for (const row of retained) {
    const article = element('article', '', 'retained-row')
    article.dataset.retained = row.round
    article.append(element('strong', labels[row.round]))
    const comparison = element('div', '', 'retained-comparison')
    for (const [key, label] of [['before', 'Before suspension'], ['after', 'After resume']]) {
      const { attempt, resultDigest, costUsd } = row[key]
      const cell = element('div')
      cell.dataset.side = key
      cell.append(element('strong', label), element('span', 'Attempt ' + attempt),
        element('code', resultDigest), element('span', usd(costUsd)))
      comparison.append(cell)
    }
    article.append(comparison)
    $('retained-rows').append(article)
  }
}

function wire() {
  for (const site of roofs) {
    const hit = witnessAt(rounds[0], site)
    $('jump-' + site).disabled = !hit
    $('jump-' + site + '-angle').textContent = hit ? formatAngle(hit.angle) : 'unavailable'
    $('jump-' + site).addEventListener('click', () => void select(rounds[0], site, true))
  }
  for (const round of rounds) {
    const button = element('button', labels[round.round] + (round.round === 'stock' ? ' arm' : ''))
    button.type = 'button'
    button.dataset.round = round.round
    button.addEventListener('click', () => void select(round))
    $('shapes').append(button)
  }
  for (const button of document.querySelectorAll('[data-roof]')) {
    button.addEventListener('click', () => void select(selected, button.dataset.roof))
  }
  $('camera').addEventListener('click', () => shaded?.reset())
  $('shaded').addEventListener('webglcontextlost', () => {
    shaded?.dispose()
    shaded = null
    displayMode()
    draw()
  })
  $('angle').addEventListener('input', ({ target }) => goTo(target.valueAsNumber))
  $('play').addEventListener('click', play)
  $('source').addEventListener('toggle', scrollSource)
  reduced.addEventListener('change', () => pause())
  const observer = new ResizeObserver(draw)
  for (const id of [...canvases, 'shaded']) observer.observe($(id))
}

window.sharedCrank = {
  getState: () => ({ ready: Boolean(model && modelSha === selected.sha), roof, round: selected.round, angle, leg,
    playing, lift, shaft: model?.shaft.quaternion.toArray() }),
}

displayMode()
outcome()
timeline()
retainedRows()
$('detail-title').closest('section').hidden = true
wire()
void select(selected)
