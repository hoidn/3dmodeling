import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { checkRequest, resume, start } from '../src/shared/record.js'
import { source } from '../src/shared/workspace.js'
import { packageShared } from '../src/shared/package.js'
import { sha256 } from '../src/vent/artifacts.js'
import { fixture } from './shared-cli.mjs'
import { controlPoints } from './shared-controls.mjs'

const exec = promisify(execFile)
const executablePath = process.env.CHROMIUM_PATH
assert.ok(executablePath, 'Set CHROMIUM_PATH to a local Chromium executable')
await assert.rejects(exec(process.execPath, ['src/shared/package.js']), /Usage: /)

const captures = await mkdtemp(join(tmpdir(), 'shared-browser-'))
const proposal = (key) => ({ points: controlPoints[key].map(([s, h]) => ({ s, h })) })
const revision = [proposal('east'), { __fault: 'distinct-usage', proposal: proposal('both') }]
const released = 'Released GLB'
const operator = 'private-browser-operator'
const parseHTML = (html) => JSON.parse(html.match(/<script id="shared-data" type="application\/json">(.*?)<\/script>/s)[1])
const issue = (recording, label) => join(captures, recording.label + '-' + label + '.png')
const capture = (page, recording, label, fullPage = false) => page.screenshot({ path: issue(recording, label), fullPage })

async function record(label, sequence, answer) {
  const workspace = await fixture(sequence)
  if (answer === 'EXPIRED') {
    const path = join(workspace.root, source)
    const body = await readFile(path, 'utf8')
    await writeFile(path, body.replace(':timeout-sec 3600', ':timeout-sec 5'))
    workspace.expiryFixture = true
  }
  const before = await start(workspace)
  let trace = before
  let request
  if (answer) {
    assert.equal(before.run.status, 'suspended')
    request = await checkRequest(workspace.root, before)
    if (answer === 'EXPIRED') {
      assert.equal(request.timeout_sec, 5)
      await delay(Math.max(0, request.deadline * 1000 - Date.now() + 100))
    } else {
      const result = await workspace.cli(['input', 'answer', before.run.run_id, request.request_id,
        '--value', JSON.stringify(answer), '--by', operator, '--state-dir', workspace.state])
      assert.equal(result.code, 0, result.stderr)
    }
    trace = await resume(workspace.root)
    assert.equal(trace.run.run_id, before.run.run_id)
  }
  assert.equal(trace.run.status, 'completed')
  assert.equal((await workspace.starts()).length, sequence.length)
  const publication = join(workspace.root, 'index.html')
  const { stdout } = await exec(process.execPath, ['src/shared/package.js', workspace.root], { timeout: 120000 })
  assert.equal(stdout.trim(), publication)
  const path = join(captures, label + '.html')
  await copyFile(publication, path)
  const html = await readFile(path, 'utf8')
  for (const privateValue of [workspace.root, workspace.env.HOME, operator, 'memo.jsonl', 'prompt.txt']) {
    assert.ok(!html.includes(privateValue), 'Publication exposes ' + privateValue)
  }
  const { receipt, assets } = parseHTML(html)
  assert.equal(receipt.usage.synthetic, true)
  assert.equal(receipt.decision, answer === 'RELEASE' ? 'release' : 'hold')
  assert.deepEqual(Object.keys(assets).sort(), [...new Set(receipt.rounds.map(({ sha }) => sha))].sort())
  console.log(label + ' HTML at ' + path)
  return { label, path, html, workspace, trace, before, request, receipt, assets, publication }
}

const [release, hold, rejected, expired] = await Promise.all([
  record('release', revision, 'RELEASE'),
  record('hold', [proposal('both')], 'HOLD'),
  record('rejected', [{ points: [{ s: 1, h: 53 }, { s: 2, h: -53 }] }]),
  record('expired', [proposal('both')], 'EXPIRED'),
])
assert.deepEqual(release.receipt.rounds.map(({ round }) => round), ['stock', 'first', 'revision'])
assert.ok(release.receipt.rounds[1].east.passed && !release.receipt.rounds[1].west.passed)
assert.equal(rejected.receipt.reason, 'unformable-arm')
const fallback = join(captures, 'altered-copy.html')
const altered = { receipt: release.receipt, assets: { ...release.assets, [release.receipt.releasedSha]: release.assets[release.receipt.rounds[0].sha] } }
await writeFile(fallback, release.html.replace(/(<script id="shared-data" type="application\/json">).*?(<\/script>)/s,
  (_, startTag, endTag) => startTag + JSON.stringify(altered).replaceAll('<', '\\u003c') + endTag))
const browser = await chromium.launch({
  executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
})
const failures = []
const ready = (page) => page.waitForFunction(() => window.sharedCrank?.getState().ready)
const state = (page) => page.evaluate(() => window.sharedCrank.getState())
const glb = (page) => page.getByRole('link', { name: released, exact: true })
const wide = (page) => page.locator('#shaded')

async function open(recording, phone, mode) {
  const location = pathToFileURL(recording.path).href
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1,
    offline: true, serviceWorkers: 'block', reducedMotion: 'reduce', acceptDownloads: true,
  })
  await context.route('**/*', (route) => {
    const target = route.request().url()
    if (target === location || target.startsWith('data:') || target.startsWith('blob:')) return route.continue()
    failures.push('Unexpected request ' + target)
    return route.abort()
  })
  await context.routeWebSocket('**/*', (socket) => {
    failures.push('Unexpected socket ' + socket.url())
    return socket.close()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  await page.addInitScript((disabled) => {
    if (!disabled) {
      const prototype = WebGL2RenderingContext.prototype
      const create = prototype.createVertexArray
      window.createdVertexArrays = 0
      prototype.createVertexArray = function () {
        window.createdVertexArrays++
        return create.call(this)
      }
    }
    const native = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type !== 'webgl2') return native.call(this, type, options)
      if (disabled) return null
      return native.call(this, type, { ...options, preserveDrawingBuffer: true })
    }
  }, mode === 'disabled')
  page.on('pageerror', (error) => failures.push(error.stack))
  page.on('crash', () => failures.push('Page crashed'))
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text())
  })
  await page.goto(location)
  await ready(page)
  return page
}

async function loseContext(page) {
  await wide(page).evaluate((canvas) => canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await wide(page).waitFor({ state: 'hidden' })
}

async function download(page, label) {
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name: label, exact: true }).click()
  const downloaded = await pending
  assert.equal(await downloaded.failure(), null)
  return readFile(await downloaded.path())
}

async function assertOpening(page, recording, phone) {
  assert.match(await page.locator('#provenance').textContent(), /Stand-in.*synthetic/)
  assert.match(await page.locator('#decision').textContent(), new RegExp(recording.receipt.decision, 'i'))
  const rects = await page.evaluate((mobile) => ({
    overflow: document.documentElement.scrollWidth > innerWidth,
    evidence: document.querySelector(mobile ? '#recording-jump' : '[data-group="stock"]').getBoundingClientRect().bottom,
    scene: document.querySelector('.scene').getBoundingClientRect().bottom,
    viewport: innerHeight,
  }), phone)
  assert.equal(rects.overflow, false)
  assert.ok(rects.evidence <= rects.viewport && rects.scene <= rects.viewport, 'Opening frame must show the model and evidence')
  assert.equal((await state(page)).roof, 'east')
  assert.equal((await state(page)).angle, recording.receipt.rounds[0].east.metrics.contactWitness.angle)
  assert.equal(await glb(page).count(), 0)
}

async function assertPose(page, round, site, angle) {
  const selected = await state(page)
  assert.equal(selected.round, round.round)
  assert.equal(selected.roof, site)
  assert.equal(selected.angle, angle)
  const properties = await page.locator('.projection canvas').evaluateAll((items) => items.map((canvas) => ({
    angle: Number(canvas.dataset.angle), scale: Number(canvas.dataset.scale),
    painted: new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer)
      .some((pixel, _, all) => pixel !== all[0]),
  })))
  assert.equal(properties.length, 4)
  assert.ok(properties.every((view) => view.painted && view.angle === angle))
  assert.ok(properties[0].scale > 0)
  assert.equal(properties[0].scale, properties[2].scale)
  assert.match(await page.locator('#' + site + '-readings').textContent(), /I .*mm.*O .*mm/)
}

async function assertContact(page, recording, mode, phone) {
  const stock = recording.receipt.rounds[0]
  for (const site of ['east', 'west']) {
    const button = page.locator('#jump-' + site)
    await button.press('Space')
    await ready(page)
    const witness = stock[site].metrics.contactWitness
    assert.equal(witness.stud, site === 'east' ? 0 : 1)
    assert.ok(Math.abs(witness.angle - (site === 'east' ? 3.337744 : 19.411434)) < 0.002)
    await assertPose(page, stock, site, witness.angle)
    assert.match(await page.locator('#contact').textContent(), /stud contact/)
    assert.match(await page.locator('#pose-note').textContent(), /Inspection only/)
    await capture(page, recording, (phone ? 'phone-' : 'desktop-') + mode + '-' + site, true)
  }
}

async function assertSwap(page, recording, mode, phone) {
  const previous = await state(page)
  const final = recording.receipt.rounds.at(-1)
  await page.locator('[data-round="' + final.round + '"]').press('Space')
  await ready(page)
  await assertPose(page, final, previous.roof, previous.angle)
  const swapped = await state(page)
  assert.deepEqual([swapped.leg, swapped.shaft, swapped.lift], [previous.leg, previous.shaft, previous.lift])
  assert.equal(await page.locator('.projection[data-passed="true"]').count(), 2)
  await capture(page, recording, (phone ? 'phone-' : 'desktop-') + mode + '-swap', true)
  await page.locator('#play').press('Space')
  assert.equal((await state(page)).angle, 30)
  assert.ok(Math.abs((await state(page)).lift - 400) < 0.001)
  assert.match(await page.locator('#measured-lift').textContent(), /400 mm/)
  await page.locator('#angle').press('ArrowLeft')
  assert.ok((await state(page)).angle < 30, 'Keyboard moves the scrubber')
  await page.locator('#play').press('Space')
  await page.locator('#play').press('Space')
  assert.equal((await state(page)).angle, 0)
}

async function assertPlaybackSwitch(page, recording, mode) {
  const final = recording.receipt.rounds.at(-1)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.getByRole('button', { name: 'Play opening and return', exact: true }).waitFor()
  await page.clock.install()
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100))
  await page.locator('#play').evaluate((button) => button.click())
  await page.clock.runFor(800)
  const moving = await state(page)
  assert.ok(moving.playing && moving.angle > 0 && moving.angle < 30)
  if (mode === 'lost') await loseContext(page)
  await page.evaluate((name) => {
    const click = (selector) => document.querySelector(selector).click()
    click('[data-roof="east"]')
    click('[data-round="stock"]')
    click('[data-round="' + name + '"]')
    click('[data-roof="west"]')
    if (document.querySelector('#glb-download').hasAttribute('href')) throw new Error('Stale GLB link')
  }, final.round)
  await ready(page)
  await assertPose(page, final, 'west', moving.angle)
  assert.equal((await state(page)).playing, false)
  const stable = await state(page)
  await page.clock.runFor(1800)
  assert.deepEqual(await state(page), stable)
  await page.evaluate(() => {
    window.observedOpen = false
    const observer = new MutationObserver(() => {
      const { angle, lift } = window.sharedCrank.getState()
      if (angle === 30 && Math.abs(lift - 400) < 0.001) {
        window.observedOpen = true
        observer.disconnect()
      }
    })
    observer.observe(document.querySelector('#lift'), { childList: true })
    document.querySelector('#play').click()
  })
  await page.clock.runFor(1800)
  assert.equal(await page.evaluate(() => window.observedOpen), true, 'Playback renders the measured 400 mm open pose')
  assert.equal((await state(page)).leg, 'return')
  await page.clock.runFor(1200)
  assert.equal((await state(page)).angle, 0)
  assert.equal((await state(page)).playing, false)
}

function expectedRetained(recording) {
  const providers = (trace) => trace.steps.filter(({ kind }) => kind === 'provider')
  const first = providers(recording.before)
  const final = providers(recording.trace)
  const details = (step) => ({ attempt: step.attempt, resultDigest: step.result_digest, costUsd: step.usage.cost_usd })
  const rounds = recording.receipt.steps.filter(({ kind }) => kind === 'provider')
  return first.map((step, index) => ({ round: rounds[index].round, before: details(step), after: details(final[index]) }))
}

async function assertRounds(page, recording) {
  const { rounds, steps } = recording.receipt
  for (const round of rounds) {
    const group = page.locator('[data-group="' + round.round + '"]')
    const siblings = steps.filter((step) => step.kind === 'inspect' && step.round === round.round)
    assert.equal(await group.locator('.fingerprint').getAttribute('title'), round.sha)
    assert.equal(await group.getByRole('button').count(), 3)
    const tracks = await group.locator('.track').evaluateAll((items) => items.map((item) => {
      const { x, width } = item.getBoundingClientRect()
      return [x, width]
    }))
    assert.equal(tracks.length, siblings.length)
    assert.ok(tracks.every(([x, width]) => x === tracks[0][0] && width === tracks[0][1]))
    const overlap = Math.min(...siblings.map(({ endMs }) => endMs)) - Math.max(...siblings.map(({ startMs }) => startMs))
    const begin = Math.min(...siblings.map(({ startMs }) => startMs))
    const duration = Math.max(...siblings.map(({ endMs }) => endMs)) - begin
    assert.ok(overlap > 0, 'Stand-in really ran all three checks during a shared interval')
    assert.match(await group.locator('.concurrency').textContent(), new RegExp('^' + overlap.toFixed(0) + ' ms observed three-way overlap$'))
    for (const [index, step] of siblings.entries()) {
      const bar = group.locator('.bar').nth(index)
      const { left, width } = await bar.evaluate((item) => ({ left: parseFloat(item.style.left), width: parseFloat(item.style.width) }))
      assert.ok(Math.abs(left - 100 * (step.startMs - begin) / duration) < 0.001)
      assert.ok(Math.abs(width - 100 * (step.endMs - step.startMs) / duration) < 0.001)
    }
  }
}

async function assertEffects(page, recording) {
  const { receipt } = recording
  const steps = page.locator('[data-step]')
  assert.equal(await steps.count(), receipt.steps.length)
  for (const [index, step] of receipt.steps.entries()) {
    const button = page.locator('[data-step="' + index + '"]')
    await button.press('Space')
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    const details = await page.locator('#evidence').textContent()
    for (const value of [step.kind, 'Attempt' + step.attempt, step.inputDigest, step.resultDigest, step.artifactDigest, step.reason]) {
      if (value !== null) assert.ok(details.includes(value), 'Missing displayed evidence for ' + value)
    }
    if (step.points) for (const { s, h } of step.points) assert.ok(details.includes('(' + s + ', ' + h + ')'))
    assert.equal(await page.locator('#source-location').textContent(), 'shared.orc:' + step.line + ':' + step.column)
    assert.equal(await page.locator('#source-code [aria-current]').textContent(), receipt.source.split('\n')[step.line - 1])
  }
}

async function assertRetained(page, recording) {
  const expected = expectedRetained(recording)
  assert.deepEqual(recording.receipt.retained, expected)
  assert.equal(new Set(expected.map(({ before }) => before.costUsd)).size, expected.length)
  const rows = page.locator('[data-retained]')
  assert.equal(await rows.count(), expected.length)
  for (const row of expected) {
    for (const side of ['before', 'after']) {
      const { attempt, resultDigest, costUsd } = row[side]
      const cell = page.locator('[data-retained="' + row.round + '"] [data-side="' + side + '"]')
      assert.equal(await cell.locator('code').textContent(), resultDigest)
      assert.deepEqual(await cell.locator('span').allTextContents().then(([text, price]) =>
        [text, Number(price.replace('USD ', ''))]), ['Attempt ' + attempt, costUsd])
    }
  }
  if (!recording.request) return
  await assertRequestOrder(page, recording)
  await page.locator('#retained').scrollIntoViewIfNeeded()
  await capture(page, recording, 'retained')
}

async function assertRequestOrder(page, recording) {
  const tail = await page.locator('#timeline > .event, #timeline > button[data-step="' + (recording.receipt.steps.length - 1) + '"]')
    .allTextContents()
  const resumeEvent = 'Same run resumedZero provider cap'
  const operatorReply = 'Recording operator · ' + recording.receipt.request.value + 'Host reply'
  const transition = recording.receipt.request.variant === 'EXPIRED'
    ? [resumeEvent, 'Approval request expiredRuntime'] : [operatorReply, resumeEvent]
  const outcome = recording.receipt.decision === 'release' ? 'Release selected' : 'Part withheld'
  assert.deepEqual(tail.slice(-4), ['Run suspendedApproval requested', ...transition, outcome + 'Recorded outcome'])
}

async function assertExpiry() {
  const { root } = expired.workspace
  assert.equal(expired.receipt.reason, 'expired')
  assert.equal(expired.receipt.request.variant, 'EXPIRED')
  assert.equal(expired.receipt.request.role, null)
  assert.equal(expired.trace.steps.find(({ kind }) => kind === 'request_input').host_reply.origin, 'runtime')
  await assert.rejects(readFile(join(root, 'interrupted.json')), { code: 'ENOENT' })
  const page = await open(expired, false, 'disabled')
  try {
    await assertRetained(page, expired)
    await assertDownloadLineage(page, expired)
    console.log('Verified runtime expiry after zero-cap resume')
  } finally {
    await page.context().close()
  }
}

async function assertCachedBindings() {
  const page = await open(release, false, 'webgl')
  try {
    const rounds = release.receipt.rounds.map(({ round }) => round)
    const select = async (round) => {
      await page.locator('[data-round="' + round + '"]').click()
      await ready(page)
      assert.equal((await state(page)).round, round)
    }
    for (const round of rounds) await select(round)
    const warm = await page.evaluate(() => window.createdVertexArrays)
    assert.ok(warm > 0, 'The warmup rendered real WebGL geometry')
    for (const round of [...rounds, ...rounds]) await select(round)
    assert.equal(await page.evaluate(() => window.createdVertexArrays), warm,
      'Revisiting all decoded clips should reuse their WebGL vertex arrays')
    console.log('Verified repeated swaps reused ' + warm + ' WebGL vertex arrays')
  } finally {
    await page.context().close()
  }
}

async function assertDownloadLineage(page, recording) {
  const { receipt, request, trace, workspace } = recording
  const json = await download(page, 'Receipt JSON')
  assert.deepEqual(JSON.parse(json), receipt)
  if (!receipt.releasedSha) {
    assert.equal(await glb(page).count(), 0)
    return
  }
  const bytes = await download(page, released)
  const hash = sha256(bytes)
  const round = receipt.rounds.at(-1)
  assert.equal(hash, receipt.releasedSha)
  assert.equal(hash, round.sha)
  const inspectors = trace.steps.filter(({ call }) => call.workspace?.startsWith('artifacts/' + round.round + '/'))
  assert.equal(inspectors.length, 3)
  const saved = JSON.parse(await readFile(join(workspace.root, 'request.json'), 'utf8'))
  assert.deepEqual(saved, request)
  const shown = saved.show
  const [file, ...measurements] = await Promise.all(shown.map(({ path }) => readFile(join(workspace.root, path))))
  assert.deepEqual(file, bytes)
  for (const [index, inspector] of inspectors.entries()) {
    const inputs = JSON.parse(await readFile(join(trace.run.run_root, dirname(inspector.result_path), 'inputs.json'), 'utf8'))
    assert.deepEqual(inputs.asset.glb, { path: shown[0].path, sha: hash })
    assert.equal(inspector.value.glb_sha, hash)
    assert.equal(inspector.value.measurement.path, shown[index + 1].path)
    const measurementHash = sha256(measurements[index])
    assert.equal(measurementHash, inspector.value.measurement.sha)
    assert.equal(shown[index + 1].sha256, 'sha256:' + measurementHash)
  }
  assert.equal(shown[0].sha256, 'sha256:' + hash)
  assert.deepEqual(receipt.request.shownHashes, shown.map(({ sha256: hash }) => hash))
}

async function testPlayer(recording, phone, mode) {
  const page = await open(recording, phone, mode)
  try {
    await assertOpening(page, recording, phone)
    assert.equal(await wide(page).isVisible(), mode !== 'disabled')
    if (mode === 'webgl') await capture(page, recording, phone ? 'phone-opening' : 'desktop-opening')
    await assertContact(page, recording, mode, phone)
    await assertSwap(page, recording, mode, phone)
    if (mode === 'lost' || (!phone && mode === 'webgl')) await assertPlaybackSwitch(page, recording, mode)
    if (mode === 'lost') {
      assert.equal(await page.locator('#elevation').isVisible(), true)
      await capture(page, recording, (phone ? 'phone-' : 'desktop-') + 'fallback', true)
    }
    if (mode === 'webgl') await assertRounds(page, recording)
    if (!phone && mode === 'webgl') {
      await assertEffects(page, recording)
      await assertRetained(page, recording)
    }
    await assertDownloadLineage(page, recording)
    await page.locator('#jump-east').click()
    assert.equal(await glb(page).count(), 0)
  } finally {
    await page.context().close()
  }
}

try {
  await assertExpiry()
  await assertCachedBindings()
  for (const recording of [release, hold]) {
    for (const phone of [false, true]) {
      for (const mode of ['webgl', 'disabled', 'lost']) await testPlayer(recording, phone, mode)
    }
  }
  const rejectedPage = await open(rejected, false, 'disabled')
  await assertEffects(rejectedPage, rejected)
  await assertDownloadLineage(rejectedPage, rejected)
  assert.equal(await rejectedPage.locator('[data-round="first"]').count(), 0)
  await rejectedPage.context().close()
  const tampered = await open({ path: fallback }, false, 'disabled')
  await tampered.locator('[data-round="revision"]').click()
  await ready(tampered)
  await tampered.getByText('The browser could not verify the released GLB.').waitFor()
  assert.equal(await glb(tampered).count(), 0)
  await tampered.context().close()
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
}

const alteredPath = join(release.workspace.root, release.request.show[2].path)
const originalEvidence = await readFile(alteredPath)
const originalHTML = await readFile(release.publication)
try {
  await writeFile(alteredPath, Buffer.concat([originalEvidence, Buffer.from('\n')]))
  await assert.rejects(packageShared(release.workspace.root, release.publication), /Changed|mismatch/)
  assert.deepEqual(await readFile(release.publication), originalHTML)
} finally {
  await writeFile(alteredPath, originalEvidence)
}
console.log('Verified portable release, approval hold, rejected points, both collisions, retained costs and frozen downloads')
console.log('Release HTML at ' + release.path)
console.log('Hold HTML at ' + hold.path)
