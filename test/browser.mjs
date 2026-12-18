import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { fixtures } from '../src/fixture.js'
import { checkPaths, probeSpec, worldGeometry } from '../src/paths.js'
import { glbFile, loadWall, writeWall } from './wall.mjs'

const executablePath = process.env.CHROMIUM_PATH
assert.ok(executablePath, 'Set CHROMIUM_PATH to a local Chromium executable')
const workflow = process.argv.includes('--workflow')
const source = workflow ? (await import('./orchestration.mjs')).viewerPath : 'runs/doorway/index.html'
const captures = await mkdtemp('runs/doorway/browser-')
const copy = join(captures, 'portable.html')
await copyFile(source, copy)
const url = pathToFileURL(copy).href
console.log('Browser proof in ' + captures)

const browser = await chromium.launch({
  executablePath,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
})
const failures = []

async function open(viewport, mobile = false, webgl = true) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
    offline: true, serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  await context.route('**/*', (route) => {
    const target = route.request().url()
    if (target === url || target.startsWith('data:') || target.startsWith('blob:')) return route.continue()
    failures.push('Unexpected request: ' + target)
    return route.abort()
  })
  await context.routeWebSocket('**/*', (socket) => {
    failures.push('Unexpected WebSocket: ' + socket.url())
    return socket.close()
  })
  if (!webgl) await context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...args)
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => failures.push(error.stack))
  page.on('crash', () => failures.push('Page crashed'))
  page.on('console', (message) => {
    if (message.type() === 'error' || /WebGL.*(error|lost|invalid)/i.test(message.text())) {
      failures.push(message.text())
    }
  })
  await page.goto(url)
  await page.waitForFunction(() => window.doorway?.getState().ready)
  return page
}

const state = (page) => page.evaluate(() => doorway.getState())
const choose = (page, id, value) => page.locator('#' + id).selectOption(value)

function assertRoute(current, entry, route, phase, position) {
  assert.deepEqual(
    [current.fixture, current.variant, current.probe, current.direction, current.phase, current.camera],
    [entry.fixture, entry.variant, route.probe, route.direction, phase, position],
  )
}

async function checkView(page) {
  const report = await page.evaluate(() => {
    const walk = document.querySelector('#walk')
    const gl = walk.getContext('webgl2')
    if (!gl || gl.isContextLost()) throw new Error('WebGL 2 view unavailable')
    const sample = document.createElement('canvas')
    sample.width = sample.height = 32
    const ctx = sample.getContext('2d')
    const visible = (canvas) => {
      ctx.clearRect(0, 0, 32, 32)
      ctx.drawImage(canvas, 0, 0, 32, 32)
      const pixels = new Uint32Array(ctx.getImageData(0, 0, 32, 32).data.buffer)
      return pixels.some((pixel) => pixel !== pixels[0])
    }
    return {
      glError: gl.getError(), walk: visible(walk), plan: visible(document.querySelector('#plan')),
      messageHidden: document.querySelector('#viewer-message').hidden,
    }
  })
  assert.deepEqual(report, { glError: 0, walk: true, plan: true, messageHidden: true })
  assert.deepEqual(failures, [])
}

async function checkRoutes(page, cases) {
  let checked = 0
  for (const entry of cases) {
    await choose(page, 'fixture', entry.fixture)
    await page.locator('[data-variant="' + entry.variant + '"]').click()
    for (const route of entry.report.exports.collision.routes) {
      await choose(page, 'probe', route.probe)
      await choose(page, 'direction', route.direction)
      await page.waitForFunction(() => doorway.getState().phase === 'idle')
      assertRoute(await state(page), entry, route, 'idle', route.start)
      await page.locator('#play').press('Space')
      assertRoute(await state(page), entry, route, 'finished', route.firstContact ?? route.end)
      checked++
    }
    await checkView(page)
  }
  assert.equal(checked, 24)
  console.log('Verified all 24 reported camera endpoints')
}

async function checkInterrupt(page, entry, repair) {
  await choose(page, 'fixture', entry.fixture)
  await page.locator('[data-variant="' + entry.variant + '"]').click()
  await choose(page, 'probe', 'door')
  await choose(page, 'direction', 'forward')
  await page.waitForFunction(() => doorway.getState().phase === 'idle')
  const [forward, reverse] = ['forward', 'reverse'].map((direction) =>
    entry.report.exports.collision.routes.find((route) => route.probe === 'door' && route.direction === direction))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const now = Date.UTC(2020, 0, 1)
  await page.clock.install({ time: now })
  await page.clock.pauseAt(now + 5000)
  await page.locator('#play').press('Space')
  await page.clock.runFor(64)
  const moving = await state(page)
  assert.equal(moving.phase, 'walking')
  assert.ok(moving.camera[2] > forward.start[2] && moving.camera[2] < forward.end[2])
  const status = page.locator('#walk-status')
  const movingStatus = await status.textContent()
  await choose(page, 'direction', 'reverse')
  assertRoute(await state(page), entry, reverse, 'idle', reverse.start)
  const resetStatus = await status.textContent()
  assert.ok(resetStatus?.trim())
  assert.notEqual(resetStatus, movingStatus)
  await page.clock.fastForward(3500)
  assertRoute(await state(page), entry, reverse, 'idle', reverse.start)
  assert.equal(await status.textContent(), resetStatus)
  await page.locator('#play').press('Space')
  await page.clock.fastForward(3500)
  assertRoute(await state(page), entry, reverse, 'finished', reverse.firstContact ?? reverse.end)
  await page.locator('#play').press('Space')
  await page.clock.runFor(64)
  assert.equal((await state(page)).phase, 'walking')
  await page.locator('[data-variant="clean"]').click()
  await page.waitForFunction(() => doorway.getState().variant === 'clean' && doorway.getState().phase === 'walking')
  const repaired = repair.report.exports.collision.routes.find(({ probe, direction }) =>
    probe === 'door' && direction === 'reverse')
  assertRoute(await state(page), repair, repaired, 'walking', repaired.start)
  await page.clock.fastForward(3500)
  assertRoute(await state(page), repair, repaired, 'finished', repaired.end)
  await page.clock.resume()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  console.log('Verified cancellation mid-walk and the new animated route endpoint')
}

async function captureViewport(page, name) {
  await checkView(page)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width)
  for (const control of await page.locator('button:visible, select:visible, #overlay:visible').all()) {
    const bounds = await control.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width)
  }
  await page.screenshot({ path: join(captures, name + '.png'), fullPage: true })
  const walk = page.locator('#walk')
  const before = await walk.evaluate((canvas) => canvas.toDataURL())
  await page.locator('#overlay').check()
  assert.notEqual(await walk.evaluate((canvas) => canvas.toDataURL()), before, 'collision overlay changes the render')
  await checkView(page)
  await page.screenshot({ path: join(captures, name + '-collision.png'), fullPage: true })
  await page.locator('#overlay').uncheck()
}

const coordinates = ({ doorCenter, wallProbeX, wallZ, wallThickness }) =>
  ({ doorCenter, wallProbeX, wallZ, wallThickness })

async function downloadChecks(page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download check results (JSON)' }).click()
  const download = await pending
  assert.equal(download.suggestedFilename(), 'doorway-check.json')
  return JSON.parse(await readFile(await download.path(), 'utf8'))
}

function assertCheckedPaths(report, source, assets) {
  assert.equal(report.passed, source.report.passed)
  assert.equal(report.support.passed, source.variant !== 'missing')
  assert.deepEqual(report.coordinates, coordinates(fixtures.find(({ id }) => id === source.fixture)))
  assert.equal(report.tolerances.wallContactMeters, .02)
  assert.deepEqual(report.capsule, source.report.capsule)
  for (const kind of ['environment', 'collision']) {
    const actual = report.exports[kind]
    const expected = source.report.exports[kind]
    assert.equal(actual.source.sha256,
      createHash('sha256').update(Buffer.from(assets[source.assets[kind]], 'base64')).digest('hex'))
    assertMeasuredRoutes(actual.routes, expected.routes)
  }
}

function assertMeasuredRoutes(actual, expected) {
  assert.equal(actual.length, 4)
  for (const [index, path] of actual.entries()) {
    const { firstContact, ...route } = expected[index]
    const { firstContact: actualContact, ...actualRoute } = path
    assert.deepEqual(actualRoute, route)
    if (firstContact) {
      assert.equal(actualContact?.length, 3)
      assert.ok(actualContact.every((coordinate, i) => Math.abs(coordinate - firstContact[i]) < .00001))
    } else assert.equal(actualContact, null)
  }
}

async function checkPilotExamples(page, { cases, assets }) {
  const hashes = await page.evaluateHandle(() => {
    const hashes = []
    const digest = SubtleCrypto.prototype.digest
    SubtleCrypto.prototype.digest = async function (...args) {
      const result = await digest.apply(this, args)
      hashes.push(Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join(''))
      return result
    }
    return hashes
  })
  for (const spec of fixtures) {
    await choose(page, 'fixture', spec.id)
    await page.locator('[data-variant="missing"]').click()
    await choose(page, 'direction', spec.id === 'centered' ? 'reverse' : 'forward')
    await page.locator('#overlay').uncheck()
    await page.waitForFunction(() => doorway.getState().phase === 'idle')
    await page.locator('#inspect-evidence').click()
    const before = await state(page)
    await hashes.evaluate((list) => { list.length = 0 })
    await page.getByRole('button', { name: 'Check your own doorway' }).click()
    await page.waitForFunction(() => doorway.getState().mode === 'pilot' && doorway.getState().phase === 'finished')
    const sealed = cases.find(({ fixture, variant }) => fixture === spec.id && variant === 'sealed')
    const clean = cases.find(({ fixture, variant }) => fixture === spec.id && variant === 'clean')
    assert.equal(await page.getByLabel('Visible wall GLB', { exact: true }).count(), 1)
    const current = await state(page)
    const blocked = sealed.report.exports.collision.routes.find(({ probe, direction }) =>
      probe === 'door' && direction === current.direction)
    assert.equal(current.probe, 'door')
    assert.equal(current.overlay, true)
    assert.deepEqual(current.camera, blocked.firstContact)
    assert.equal(await page.locator('#render-result').textContent(), 'Clear')
    assert.equal(await page.locator('#collision-result').textContent(), 'Blocked')
    assert.equal(await page.locator('#path-provenance').isVisible(), true)
    assert.match(await page.locator('#path-provenance').textContent(), /Injected fault/i)
    assert.equal(await page.locator('#evidence').isVisible(), false)
    assert.equal(await page.locator('#pilot-evidence tbody tr').count(), 8)
    await checkView(page)
    if (spec.id === 'centered') await page.screenshot({ path: join(captures, 'pilot-sealed.png'), fullPage: true })
    const frame = await page.locator('#walk').evaluate((canvas) => canvas.toDataURL())
    await page.locator('#overlay').uncheck()
    assert.notEqual(await page.locator('#walk').evaluate((canvas) => canvas.toDataURL()), frame)
    await page.locator('#overlay').check()
    const faultReport = await downloadChecks(page)
    assertCheckedPaths(faultReport, sealed, assets)
    assert.deepEqual((await hashes.jsonValue()).sort(), [sealed.assets.environment, sealed.assets.collision].sort())
    await hashes.evaluate((list) => { list.length = 0 })

    await page.getByRole('button', { name: 'Use repaired collider' }).click()
    await page.waitForFunction(() => doorway.getState().phase === 'finished')
    assert.equal(await page.locator('#reset-pilot').evaluate((button) => button === document.activeElement), true)
    const after = await state(page)
    const clear = clean.report.exports.collision.routes.find(({ probe, direction }) =>
      probe === 'door' && direction === current.direction)
    assert.deepEqual([after.probe, after.direction, after.camera], [current.probe, current.direction, clear.end])
    assert.equal(await page.locator('#render-result').textContent(), 'Clear')
    assert.equal(await page.locator('#collision-result').textContent(), 'Clear')
    await checkView(page)
    if (spec.id === 'centered') await page.screenshot({ path: join(captures, 'pilot-repaired.png'), fullPage: true })
    const fixedReport = await downloadChecks(page)
    assertCheckedPaths(fixedReport, clean, assets)
    assert.deepEqual(fixedReport.coordinates, faultReport.coordinates)
    assert.deepEqual(fixedReport.exports.environment, faultReport.exports.environment)
    assert.notEqual(fixedReport.exports.collision.source.sha256, faultReport.exports.collision.source.sha256)
    assert.deepEqual(await hashes.jsonValue(), [clean.assets.collision])
    await page.getByRole('button', { name: 'Back to walkthrough' }).click()
    await page.waitForFunction(() => doorway.getState().mode === 'walkthrough' && doorway.getState().ready)
    const restored = await state(page)
    for (const key of ['fixture', 'variant', 'probe', 'direction', 'overlay']) assert.equal(restored[key], before[key])
    assert.equal(await page.locator('#evidence').evaluate((evidence) => evidence.open), true)
    assert.equal(await page.locator('#pilot-evidence').isVisible(), false)
    assert.equal(await page.getByRole('table', { name: 'Dimensions' }).isVisible(), true)
  }
  console.log('Verified both freshly checked examples and repaired replays against Node')
}

async function checkInvalidExample(page) {
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      const buffer = await read.call(this)
      if (this.name !== 'collision.glb') return buffer
      const bytes = new DataView(buffer)
      const jsonLength = bytes.getUint32(12, true)
      const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)))
      const accessor = json.accessors[json.meshes[0].primitives[0].indices]
      const view = json.bufferViews[accessor.bufferView]
      const start = 28 + jsonLength + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
      bytes.setUint16(start, 65535, true)
      return buffer
    }
  })
  await page.getByRole('button', { name: 'Check your own doorway' }).click()
  await page.waitForFunction(() => doorway.getState().phase === 'error')
  assert.match(await page.locator('#viewer-message').textContent(), /Collision GLB.*GLB validation failed \(ACCESSOR_INDEX_OOB\)/)
  assert.equal(await page.getByRole('link', { name: 'Download check results (JSON)' }).count(), 0)
  await page.evaluate(() => { delete File.prototype.arrayBuffer })
  await page.getByRole('button', { name: 'Back to walkthrough' }).click()
  await page.waitForFunction(() => doorway.getState().ready)
  console.log('Verified Chromium rejected changed embedded indices before reporting any routes')
}

const localFile = (name, buffer) => ({ name, buffer, mimeType: 'model/gltf-binary' })
const pick = (page, label, payload) => page.getByLabel(label, { exact: true }).setInputFiles(payload)
const pickVisible = (page, payload) => pick(page, 'Visible wall GLB', payload)
const pickCollision = (page, payload) => pick(page, 'Collision GLB', payload)
const check = (page) => page.locator('#check-pilot').press('Enter')
const waitIdle = (page) => page.waitForFunction(() => doorway.getState().phase === 'idle')
const checksLink = (page) => page.getByRole('link', { name: 'Download check results (JSON)' })

async function enterPilot(page) {
  await page.locator('#enter-pilot').press('Enter')
  await page.waitForFunction(() => doorway.getState().phase === 'finished')
  assert.equal(await page.locator('#leave-pilot').evaluate((button) => button === document.activeElement), true)
}

async function checkWorkflow(page, { cases, assets, receipt }, name) {
  const link = page.locator('#inspect-evidence')
  const section = page.getByRole('region', { name: /Recorded .*runs/ })
  const download = page.getByRole('link', { name: /Download workflow receipt/ })
  if (!workflow) {
    assert.equal(receipt, undefined)
    assert.match(await link.textContent(), /Inspect evidence/)
    await link.press('Enter')
    assert.equal(await section.count(), 0)
    assert.equal(await download.count(), 0)
    return
  }

  assert.ok(receipt)
  assert.match(await link.textContent(), /View workflow/)
  await link.press('Enter')
  assert.equal(await section.isVisible(), true)
  await page.keyboard.press('Tab')
  assert.equal(await page.getByRole('link', { name: /Replay sealed/ }).evaluate((element) =>
    element === document.activeElement), true)
  const recorded = await section.innerText()
  for (const { runId } of [receipt.repair, receipt.recovery]) assert.ok(recorded.includes(runId))
  assert.match(recorded, /Centered\s+Passed on 1\s+Kept 1/i)
  assert.match(recorded, /Offset\s+Rejected on 1\s+Passed on 2/i)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width)
  await section.screenshot({ path: join(captures, name + '-workflow.png') })
  const pending = page.waitForEvent('download')
  await download.press('Enter')
  const receiptFile = await pending
  assert.equal(receiptFile.suggestedFilename(), 'doorway-workflow-receipt.json')
  assert.deepEqual(JSON.parse(await readFile(await receiptFile.path(), 'utf8')), receipt)

  const geometry = page.getByRole('heading', { name: /Selected geometry/ })
  await page.getByRole('button', { name: 'Missing wall' }).click()
  await page.waitForFunction(() => doorway.getState().phase === 'finished')
  assert.match(await geometry.innerText(), /Centered.*Missing wall/i)
  assert.equal(await section.innerText(), recorded)
  await choose(page, 'fixture', 'offset')
  await choose(page, 'direction', 'reverse')
  await waitIdle(page)
  assert.match(await geometry.innerText(), /Offset.*Missing wall/i)
  assert.equal(await section.innerText(), recorded)
  const before = await state(page)
  await enterPilot(page)
  assert.equal(await link.isVisible(), false)
  assert.equal(await section.isVisible(), false)
  assert.equal(await download.count(), 0)
  assert.equal(await page.getByRole('link', { name: /Replay sealed|Replay repaired/ }).count(), 0)
  const local = cases.find(({ fixture, variant }) => fixture === 'offset' && variant === 'clean')
  await pickCollision(page, localFile('local.glb', Buffer.from(assets[local.assets.collision], 'base64')))
  await check(page)
  await waitIdle(page)
  const report = await downloadChecks(page)
  assert.equal(report.exports.collision.source.kind, 'local')
  assert.equal(report.receipt, undefined)
  for (const { runId } of [receipt.repair, receipt.recovery]) assert.ok(!JSON.stringify(report).includes(runId))
  await page.locator('#leave-pilot').press('Enter')
  await waitIdle(page)
  const restored = await state(page)
  for (const key of ['fixture', 'variant', 'probe', 'direction', 'overlay']) assert.equal(restored[key], before[key])
  assert.equal(await section.innerText(), recorded)
  assert.equal(await download.isVisible(), true)

  const overlay = page.locator('#overlay')
  for (const [caption, variant] of [['Replay sealed', 'sealed'], ['Replay repaired', 'clean']]) {
    await overlay.uncheck()
    assert.equal((await state(page)).overlay, false)
    const action = page.getByRole('link', { name: new RegExp(caption) })
    await section.evaluate((element) => element.scrollIntoView())
    await action.scrollIntoViewIfNeeded()
    assert.ok(await page.locator('#walk').evaluate((element) => element.getBoundingClientRect().bottom < 0))
    await action.press('Enter')
    await page.waitForFunction(() => doorway.getState().phase === 'finished')
    const entry = cases.find((entry) => entry.fixture === 'centered' && entry.variant === variant)
    const route = entry.report.exports.collision.routes.find(({ probe, direction }) =>
      probe === 'door' && direction === 'forward')
    const replay = await state(page)
    assertRoute(replay, entry, route, 'finished', route.firstContact ?? route.end)
    assert.equal(replay.overlay, true, caption + ' enables the collision overlay')
    assert.equal(await overlay.isChecked(), true)
    assert.equal(await page.locator('#play').evaluate((element) => element === document.activeElement), true)
    await page.waitForFunction(() => {
      const { top, bottom } = document.querySelector('#walk').getBoundingClientRect()
      return top >= 0 && bottom <= innerHeight
    })
  }
  console.log('Verified offline workflow receipt, replay and local mode at ' + name + ' width')
}

async function checkPublicFiles(page, { cases, assets }) {
  for (const spec of fixtures) {
    await choose(page, 'fixture', spec.id)
    await enterPilot(page)
    for (const source of cases.filter(({ fixture }) => fixture === spec.id)) {
      await pickVisible(page, localFile('visible.glb', Buffer.from(assets[source.assets.environment], 'base64')))
      await pickCollision(page, localFile('collision.glb', Buffer.from(assets[source.assets.collision], 'base64')))
      assert.equal(await checksLink(page).count(), 0)
      assert.equal(await page.locator('#repair-pilot').isVisible(), false)
      await check(page)
      await waitIdle(page)
      const report = await downloadChecks(page)
      assertCheckedPaths(report, source, assets)
      assert.deepEqual(Object.values(report.exports).map(({ source }) => source.kind), ['local', 'local'])
    }
    await page.locator('#leave-pilot').press('Enter')
    await waitIdle(page)
  }
  console.log('Verified all six public GLB pairs through the pickers against Node')
}

async function localExports() {
  const walls = {}
  for (const [key, options] of Object.entries({
    clean: {}, sealed: { obstruction: true }, missing: { removeAdjacent: true, returnOutside: true },
    shifted: { wallOffset: .05 },
  })) {
    const path = join(captures, key + '.glb')
    await writeWall(path, options)
    walls[key] = { bytes: await readFile(path), triangles: worldGeometry(await loadWall(path)).triangles }
  }
  return walls
}

async function setLocalCoordinates(page) {
  for (const [id, value] of Object.entries({ 'door-x': '-2', 'wall-x': '-1', 'wall-z': '1', 'wall-thickness': '.24' })) {
    await page.locator('#' + id).fill(value)
  }
}

async function checkLocalPaths(page, walls) {
  await enterPilot(page)
  await setLocalCoordinates(page)
  const verify = async (visible, collision, passed, supportPassed, spec = probeSpec(-2, -1, 1, .24)) => {
    await check(page)
    await waitIdle(page)
    const report = await downloadChecks(page)
    const expected = checkPaths(walls[visible].triangles, walls[collision].triangles, spec)
    assert.deepEqual(report.coordinates, coordinates(spec))
    assert.equal(report.passed, passed)
    assert.equal(report.support.passed, supportPassed)
    assert.deepEqual(report.support, expected.support)
    for (const [kind, key] of [['environment', visible], ['collision', collision]]) {
      const actual = report.exports[kind]
      assert.equal(actual.source.sha256, createHash('sha256').update(walls[key].bytes).digest('hex'))
      assertMeasuredRoutes(actual.routes, expected.exports[kind].routes)
    }
    return report
  }

  const hostile = '<img data-filename=wall>.glb'
  await pickVisible(page, localFile('wall.glb', walls.clean.bytes))
  await pickCollision(page, localFile(hostile, walls.sealed.bytes))
  assert.ok((await page.locator('#collision-source').textContent()).includes(hostile))
  assert.equal(await page.locator('#pilot-controls img').count(), 0)
  const initial = await verify('clean', 'sealed', false, true)
  assert.equal(initial.exports.collision.source.name, hostile)
  assert.equal(await page.locator('#collision-result').textContent(), 'Blocked')
  await page.locator('#play').press('Space')
  assert.deepEqual((await state(page)).camera, initial.exports.collision.routes[0].firstContact)
  await page.screenshot({ path: join(captures, 'pilot-local-blocked.png'), fullPage: true })

  await pickCollision(page, localFile(hostile, walls.clean.bytes))
  assert.equal(await page.locator('#collision-wall').inputValue(), '')
  assert.equal(await checksLink(page).count(), 0)
  assert.equal(await page.locator('#viewer-message').isVisible(), true)
  const repaired = await verify('clean', 'clean', true, true)
  assert.deepEqual(repaired.exports.environment, initial.exports.environment)
  assert.equal(repaired.exports.collision.source.name, initial.exports.collision.source.name)
  assert.notEqual(repaired.exports.collision.source.sha256, initial.exports.collision.source.sha256)
  assert.equal(await page.locator('#collision-result').textContent(), 'Clear')
  assert.doesNotMatch(await page.locator('#pilot-example').textContent(), /example/i)
  assert.match(await page.locator('#pilot-feedback').textContent(), /overall.*pass/i)
  await checkView(page)

  await pickVisible(page, localFile('wall.glb', walls.missing.bytes))
  await verify('missing', 'clean', false, false)
  await choose(page, 'probe', 'wall')
  assert.match(await page.locator('#walk-status').textContent(), /Visible mesh.*Missing wall/i)

  await pickVisible(page, localFile('wall.glb', walls.shifted.bytes))
  await verify('shifted', 'clean', false, true)
  assert.match(await page.locator('#walk-status').textContent(), /expected Z 0\.580 m, measured 0\.630 m/i)
  assert.match(await page.locator('#verdict').textContent(), /failed/i)
  await page.locator('#play').press('Space')
  assert.match(await page.locator('#walk-status').textContent(), /expected Z 0\.580 m, measured 0\.630 m/i)

  await pickVisible(page, localFile('wall.glb', walls.clean.bytes))
  await choose(page, 'probe', 'door')
  await page.locator('#door-x').fill('-3.4')
  const outside = await verify('clean', 'clean', false, false, probeSpec(-3.4, -1, 1, .24))
  assert.ok(Object.values(outside.exports).flatMap(({ routes }) => routes).every(({ passed }) => passed))
  assert.match(await page.locator('#verdict').textContent(), /doorway works/i)
  assert.match(await page.locator('#pilot-overall').textContent(), /fail/i)
  console.log('Verified transformed local exports, same-name replacement, missing wall, wrong depth and unsupported opening')
}

async function checkLocalErrors(page, walls) {
  const jsonLength = walls.clean.bytes.readUInt32LE(12)
  const document = JSON.parse(walls.clean.bytes.subarray(20, 20 + jsonLength))
  document.buffers[0].uri = 'https://example.invalid/wall.bin'
  const uri = glbFile(document, walls.clean.bytes.subarray(28 + jsonLength))
  for (const [bytes, pattern] of [
    [Buffer.alloc(0), /empty file/i],
    [Buffer.alloc(4 * 1024 * 1024 + 1), /exceeds 4 MiB/i],
    [Buffer.from(await uri.arrayBuffer()), /URI.*re-export/i],
  ]) {
    await pickCollision(page, localFile('invalid.glb', bytes))
    await check(page)
    await page.waitForFunction(() => doorway.getState().phase === 'error')
    assert.match(await page.locator('#viewer-message').textContent(), /Collision GLB.*invalid\.glb/i)
    assert.match(await page.locator('#viewer-message').textContent(), pattern)
    assert.equal(await page.locator('#viewer-message').isVisible(), true)
    assert.equal(await checksLink(page).count(), 0)
  }
  await page.locator('#wall-thickness').fill('')
  await check(page)
  assert.match(await page.locator('#viewer-message').textContent(), /wall thickness.*metres/i)
  assert.equal(await checksLink(page).count(), 0)
  await page.locator('#reset-pilot').press('Enter')
  await page.waitForFunction(() => doorway.getState().phase === 'finished')
  assert.match(await page.locator('#collision-source').textContent(), /Injected fault/i)
  assert.equal(await page.locator('#repair-pilot').isVisible(), true)
  assert.equal(Number(await page.locator('#wall-thickness').inputValue()), fixtures[1].wallThickness)
}

async function checkDelayedFiles(page, walls) {
  for (const action of ['field', 'reset', 'exit']) {
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = function () {
        if (this.name !== 'delayed.glb') return read.call(this)
        return new Promise((resolve, reject) => {
          window.finishRead = (succeed) => succeed ? resolve(read.call(this)) : reject(new Error('Late read failure'))
        })
      }
    })
    await pickCollision(page, localFile('delayed.glb', walls.clean.bytes))
    assert.equal(await page.evaluate(() => typeof window.finishRead), 'undefined')
    await check(page)
    await page.waitForFunction(() => typeof window.finishRead === 'function')
    if (action === 'field') {
      const plan = page.locator('#plan')
      const before = await plan.evaluate((canvas) => canvas.toDataURL())
      await page.locator('#door-x').fill('-2.125')
      assert.notEqual(await plan.evaluate((canvas) => canvas.toDataURL()), before)
    } else if (action === 'reset') {
      await page.locator('#reset-pilot').press('Enter')
      await page.waitForFunction(() => doorway.getState().phase === 'finished')
    } else {
      await page.locator('#leave-pilot').press('Enter')
      await waitIdle(page)
    }
    const before = await state(page)
    const message = await page.locator('#viewer-message').textContent()
    await page.evaluate(({ succeed, byteLength }) => new Promise((settled) => {
      if (succeed) {
        const digest = SubtleCrypto.prototype.digest
        SubtleCrypto.prototype.digest = async function (algorithm, bytes) {
          const result = await digest.call(this, algorithm, bytes)
          if (bytes.byteLength === byteLength) {
            SubtleCrypto.prototype.digest = digest
            setTimeout(settled, 0)
          }
          return result
        }
      }
      window.finishRead(succeed)
      delete window.finishRead
      delete File.prototype.arrayBuffer
      if (!succeed) setTimeout(settled, 0)
    }), { succeed: action !== 'reset', byteLength: walls.clean.bytes.length })
    assert.deepEqual(await state(page), before)
    assert.equal(await page.locator('#viewer-message').textContent(), message)
    assert.equal(await checksLink(page).count(), action === 'reset' ? 1 : 0)
  }
  await enterPilot(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('#play').press('Space')
  assert.equal((await state(page)).phase, 'walking')
  await page.locator('#leave-pilot').press('Enter')
  await waitIdle(page)
  const current = await state(page)
  await page.waitForTimeout(150)
  assert.deepEqual(await state(page), current)
  assert.equal(await page.locator('#enter-pilot').evaluate((button) => button === document.activeElement), true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  console.log('Verified invalid local input, stale read success and failure, reset and exit during a walk')
}

async function checkPlanOnly(walls) {
  const page = await open({ width: 390, height: 844 }, true, false)
  await enterPilot(page)
  assert.match(await page.locator('#viewer-message').textContent(), /WebGL 2/i)
  await pickVisible(page, localFile('wall.glb', walls.clean.bytes))
  await pickCollision(page, localFile('collider.glb', walls.shifted.bytes))
  await setLocalCoordinates(page)
  const plan = page.locator('#plan')
  const pending = await plan.evaluate((canvas) => canvas.toDataURL())
  await check(page)
  await waitIdle(page)
  assert.notEqual(await plan.evaluate((canvas) => canvas.toDataURL()), pending)
  await choose(page, 'probe', 'wall')
  assert.match(await page.locator('#pilot-feedback').textContent(), /overall.*fail/i)
  await page.getByRole('link', { name: 'Go to walk controls' }).press('Enter')
  assert.equal(await page.locator('#play').evaluate((button) => button === document.activeElement), true)
  await page.waitForFunction(() => {
    const { top, bottom } = document.querySelector('#walk').getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight
  })
  await page.keyboard.press('Space')
  const report = await downloadChecks(page)
  assert.deepEqual((await state(page)).camera, report.exports.collision.routes[2].firstContact)
  assert.equal(await page.locator('#pilot-evidence tbody tr').count(), 8)
  assert.match(await page.locator('#walk-status').textContent(), /expected Z.*measured/i)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.screenshot({ path: join(captures, 'mobile-pilot-plan-only.png'), fullPage: true })
  const table = page.getByRole('region', { name: 'Eight measured paths' })
  assert.match(await table.evaluate((element) => getComputedStyle(element, '::before').content), /Scroll/i)
  await table.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.pilot-table').scrollLeft > 0)
  await table.evaluate((element) => { element.scrollLeft = element.scrollWidth })
  await table.screenshot({ path: join(captures, 'mobile-pilot-diagnosis.png') })
  await page.context().close()
  console.log('Verified local paths, accessible results and JSON without WebGL on mobile')
}

const rgbThreshold = 8
const excessThresholdPercentagePoints = 0.1
const poses = [
  ['A', [3, 1.60, 2.9997]],
  ['B', [3, 1.60, 2.9999]],
  ['C', [3, 1.60, 3.0001]],
  ['D', [3, 1.60, 3.0003]],
]

async function captureCrossing(page, direction) {
  await choose(page, 'direction', direction)
  await page.waitForFunction(() => doorway.getState().phase === 'idle')
  const order = direction === 'forward' ? poses : [...poses].reverse()
  const { frames, pairs } = await page.evaluate(({ order, rgbThreshold }) => {
    const walk = document.querySelector('#walk')
    const canvas = document.createElement('canvas')
    canvas.width = walk.width
    canvas.height = walk.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const frames = order.map(([id, position]) => {
      const pose = doorway.setPose(position)
      if (pose.drawingBuffer[0] !== canvas.width || pose.drawingBuffer[1] !== canvas.height) {
        throw new Error('Capture dimensions differ from the drawing buffer')
      }
      ctx.drawImage(walk, 0, 0)
      return {
        id, pose, png: canvas.toDataURL('image/png'),
        pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      }
    })
    const pairs = frames.slice(1).map((after, index) => {
      const before = frames[index]
      const diff = ctx.createImageData(canvas.width, canvas.height)
      let changedPixels = 0
      for (let i = 0; i < diff.data.length; i += 4) {
        const changed = Math.max(
          Math.abs(before.pixels[i] - after.pixels[i]),
          Math.abs(before.pixels[i + 1] - after.pixels[i + 1]),
          Math.abs(before.pixels[i + 2] - after.pixels[i + 2]),
        ) > rgbThreshold
        if (changed) changedPixels++
        diff.data[i] = diff.data[i + 1] = diff.data[i + 2] = changed ? 255 : 0
        diff.data[i + 3] = 255
      }
      ctx.putImageData(diff, 0, 0)
      const totalPixels = canvas.width * canvas.height
      return {
        id: before.id + '-' + after.id, changedPixels, totalPixels,
        percentage: 100 * changedPixels / totalPixels, png: canvas.toDataURL('image/png'),
      }
    })
    return { frames: frames.map(({ id, pose, png }) => ({ id, pose, png })), pairs }
  }, { order, rgbThreshold })

  const baseline = frames[0].pose
  assert.equal(baseline.exposure, 1)
  assert.ok(baseline.drawingBuffer.every((size) => size > 0))
  for (const [index, { pose }] of frames.entries()) {
    assert.deepEqual([pose.fixture, pose.variant, pose.probe, pose.direction, pose.overlay],
      ['centered', 'clean', 'door', direction, false])
    assert.deepEqual(pose.camera, order[index][1])
    assert.equal(Math.abs(pose.cameraQuaternion[direction === 'forward' ? 1 : 3]), 1)
    assert.deepEqual([pose.projection, pose.drawingBuffer, pose.exposure],
      [baseline.projection, baseline.drawingBuffer, baseline.exposure])
  }
  await checkView(page)
  const excessPercentagePoints = pairs[1].percentage - Math.max(pairs[0].percentage, pairs[2].percentage)
  const flaggedForInspection = excessPercentagePoints > excessThresholdPercentagePoints
  const directory = join(captures, direction)
  await mkdir(directory)
  for (const image of [...frames, ...pairs]) {
    const { id, png } = image
    image.file = id + '.png'
    await writeFile(join(directory, image.file), Buffer.from(png.split(',')[1], 'base64'))
    delete image.png
  }
  console.log(direction + ' crossing excess: ' + excessPercentagePoints.toFixed(4) + ' pp' +
    (flaggedForInspection ? ' (inspect the captured pairs)' : ''))
  return { frames, pairs, excessPercentagePoints, flaggedForInspection }
}

try {
  const desktop = await open({ width: 1440, height: 900 })
  await captureViewport(desktop, 'desktop')
  const data = JSON.parse(await desktop.locator('#doorway-data').textContent())
  const { cases } = data
  await checkWorkflow(desktop, data, 'desktop')
  await checkPilotExamples(desktop, data)
  await checkInvalidExample(desktop)
  const walls = await localExports()
  await checkPublicFiles(desktop, data)
  await checkLocalPaths(desktop, walls)
  await checkLocalErrors(desktop, walls)
  await checkDelayedFiles(desktop, walls)
  await checkRoutes(desktop, cases)
  const offset = cases.filter(({ fixture }) => fixture === 'offset')
  await checkInterrupt(desktop, offset.find(({ variant }) => variant === 'sealed'),
    offset.find(({ variant }) => variant === 'clean'))
  await choose(desktop, 'fixture', 'centered')
  await desktop.locator('[data-variant="clean"]').click()
  await choose(desktop, 'probe', 'door')
  const forward = await captureCrossing(desktop, 'forward')
  const reverse = await captureCrossing(desktop, 'reverse')
  const settings = (pass) => {
    const { projection, drawingBuffer, exposure } = pass.frames[0].pose
    return { projection, drawingBuffer, exposure }
  }
  assert.deepEqual(settings(reverse), settings(forward))
  await desktop.context().close()

  const mobile = await open({ width: 390, height: 844 }, true)
  await captureViewport(mobile, 'mobile')
  await mobile.setViewportSize({ width: 320, height: 844 })
  await checkWorkflow(mobile, data, 'mobile')
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 320)
  await mobile.screenshot({ path: join(captures, 'mobile-evidence.png'), fullPage: true })
  await mobile.getByRole('button', { name: 'Check your own doorway' }).click()
  await mobile.waitForFunction(() => doorway.getState().phase === 'finished')
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 320)
  await checkView(mobile)
  await mobile.screenshot({ path: join(captures, 'mobile-pilot.png'), fullPage: true })
  await mobile.context().close()
  await checkPlanOnly(walls)

  assert.deepEqual(failures, [])
  const report = {
    chromium: browser.version(), renderer: 'SwiftShader', rgbThreshold, excessThresholdPercentagePoints,
    forward, reverse,
    unmeasured: ['Reference silhouette', 'Hardware frame time'],
  }
  await writeFile(join(captures, 'crossing-report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('Verified desktop and mobile rendering with outbound traffic denied')
} finally {
  await browser.close()
}
