import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, copyFile, mkdtemp, readFile, rename, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { sha256 } from '../src/vent/artifacts.js'
import { report } from '../src/vent/record.js'

const exec = promisify(execFile)
const executablePath = process.env.CHROMIUM_PATH
assert.ok(executablePath, 'Set CHROMIUM_PATH to a local Chromium executable')
const showcase = (...args) => exec(process.execPath, ['src/vent/showcase.js', ...args], { timeout: 300000 })
const published = ({ stdout }) => {
  const path = stdout.trim().split('\n').at(-1)
  assert.match(path, /^runs\/vent\/[\w-]+\/index\.html$/)
  assert.ok(stdout.split('\n').includes(dirname(path)), 'Print the batch root on launch')
  return path
}
const source = published(await showcase())
const captures = await mkdtemp('runs/vent/browser-')
const copy = join(captures, 'portable.html')
await copyFile(source, copy)
const url = pathToFileURL(copy).href
const html = await readFile(copy, 'utf8')
const { receipts, assets } = JSON.parse(html.match(/<script id="vent-data" type="application\/json">(.*?)<\/script>/s)[1])
assert.deepEqual(receipts.map(({ reason }) => reason), ['revision-pass', 'stock-pass', 'route-exhausted'])
assert.equal(new Set(receipts.map(({ runId }) => runId)).size, 3)
assert.equal(new Set(receipts.map(({ stock }) => stock.sha)).size, 1)
assert.equal(Object.keys(assets).length, 2)
assert.ok(!html.includes(process.cwd()))
assert.doesNotMatch(html, /runs\/vent\/|bundle\.json|memo\.jsonl|result\.json/)
console.log('Browser evidence in ' + captures)

const brief = join(captures, 'editable.json')
await writeFile(brief, JSON.stringify({ studs: [{ radius: 120, angle: -9 }, { radius: 215, angle: -15 }], blank: 53 }))
const single = published(await showcase('--brief', brief))

const browser = await chromium.launch({
  executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
})
const failures = []
const state = (page) => page.evaluate(() => ventWorkshop.getState())
const ready = (page) => page.waitForFunction(() => window.ventWorkshop?.getState().ready)
const button = (page, name) => page.getByRole('button', { name, exact: true })

async function open(viewport, mobile, { location = url, webgl = true, reducedMotion = 'reduce' } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
    offline: true, serviceWorkers: 'block', reducedMotion, acceptDownloads: true,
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
  await page.addInitScript((available) => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type !== 'webgl2') return getContext.call(this, type, options)
      if (!available) return null
      return getContext.call(this, type, { ...options, preserveDrawingBuffer: true })
    }
  }, webgl)
  page.on('pageerror', (error) => failures.push(error.stack))
  page.on('crash', () => failures.push('Page crashed'))
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text())
  })
  await page.goto(location)
  await ready(page)
  return page
}

const wide = (page) => page.locator('#workshop-scene')
const pixels = (page) => wide(page).evaluate((canvas) => canvas.toDataURL())

async function assertCamera(page) {
  assert.equal(await wide(page).isVisible(), true, 'WebGL canvas must be visible on a capable browser')
  const { x, y, width, height } = await wide(page).boundingBox()
  const front = await pixels(page)
  const cx = x + width / 2
  const cy = y + height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + height * 0.46, cy, { steps: 6 })
  await page.mouse.up()
  assert.notEqual(await pixels(page), front, 'Orbit changes the rendered pixels')
  await page.screenshot({ path: join(captures, 'revised-reverse.png') })
  await button(page, 'Reset camera').click()
  assert.equal(await pixels(page), front, 'Reset restores the initial camera')
  await wide(page).press('Shift+ArrowLeft')
  assert.notEqual(await pixels(page), front, 'The focused view can orbit with the keyboard')
  await button(page, 'Reset camera').press('Space')
  assert.equal(await pixels(page), front, 'Keyboard reset restores the initial camera')
}

async function loseContext(page) {
  await wide(page).evaluate((canvas) => {
    const context = canvas.getContext('webgl2')
    const extension = context.getExtension('WEBGL_lose_context')
    if (!extension) throw new Error('WEBGL_lose_context must be available for this acceptance check')
    extension.loseContext()
  })
  await wide(page).waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#elevation').isVisible(), true)
  assert.equal(await button(page, 'Reset camera').isVisible(), false)
  const current = await state(page)
  assert.equal(current.variant, 'stock')
  assert.equal(current.angle, receipts[0].stock.fit.metrics.contactWitness.angle)
}

async function download(page, name) {
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name, exact: true }).click()
  const file = await pending
  assert.equal(await file.failure(), null)
  return readFile(await file.path())
}

async function assertReturn(page) {
  const openFrame = await wide(page).isVisible() ? await pixels(page) : null
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  await button(page, 'Play opening and return').press('Space')
  await page.clock.runFor(1800)
  const returning = await state(page)
  assert.equal(returning.leg, 'return')
  assert.ok(returning.angle > 0 && returning.angle < 30)
  if (openFrame) assert.notEqual(await pixels(page), openFrame, 'WebGL follows the return leg')
  await page.clock.runFor(1800)
  const closed = await state(page)
  assert.equal(closed.leg, 'return')
  assert.equal(closed.angle, 0)
  assert.ok(Math.abs(closed.lift) < 0.01)
  assert.equal(closed.playing, false)
  await page.emulateMedia({ reducedMotion: 'reduce' })
}

async function assertContact(page) {
  const initial = await state(page)
  const { firstContact, contactWitness } = receipts[0].stock.fit.metrics
  const contact = firstContact?.to ?? contactWitness.angle
  assert.equal(initial.runId, receipts[0].runId)
  assert.equal(initial.angle, contact)
  assert.equal(initial.variant, 'stock')
  assert.match(await page.locator('#stage-title').textContent(), /Crank hits the roof mount/)
  const caption = await page.locator('#stage-caption').textContent()
  assert.match(caption, new RegExp('Contact witness.*Stud ' + (contactWitness.stud + 1)))
  assert.equal(Number(await page.locator('#gap-plot').getAttribute('data-angle')), contact)
  assert.match(await page.locator('#gap-plot').getAttribute('aria-label'), /0 mm.*3 mm/)
  assert.match(await page.locator('#end-view').getAttribute('aria-label'), /[Cc]ontact/)
  const contactFrame = await wide(page).isVisible() ? await pixels(page) : null
  const painted = await page.locator('canvas').evaluateAll((canvases) => canvases.filter((canvas) => canvas.clientWidth)
    .map((canvas) => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return true
      const pixels = new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer)
      return pixels.some((pixel) => pixel !== pixels[0])
    }))
  assert.equal(painted.length, 3)
  assert.ok(painted.every(Boolean))
  await button(page, 'Replay to contact').press('Space')
  assert.equal((await state(page)).angle, contact)
  await page.locator('#angle').focus()
  await page.locator('#angle').press('ArrowRight')
  assert.ok((await state(page)).angle > contact)
  if (contactFrame) {
    assert.notEqual(await pixels(page), contactFrame, 'WebGL follows the angle control')
    await button(page, 'Replay to contact').press('Space')
    assert.equal(await pixels(page), contactFrame, 'WebGL returns to the measured contact pose')
  }
}

async function assertAnimatedStop(page) {
  await page.clock.install()
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500))
  const atContact = await state(page)
  await button(page, 'Replay to contact').evaluate((control) => control.click())
  await page.clock.runFor(82)
  const moving = await state(page)
  assert.ok(moving.playing && moving.angle > 0 && moving.angle < atContact.angle)
  assert.equal(await page.locator('#scene-hit').isVisible(), false)
  await page.clock.runFor(400)
  assert.deepEqual(await state(page), atContact)
  assert.equal(await page.locator('#scene-hit').isVisible(), true)
  await page.clock.runFor(400)
  assert.deepEqual(await state(page), atContact)
}

async function assertTrace(page) {
  const steps = page.locator('[data-step]')
  assert.equal(await steps.count(), 7)
  const fit = receipts[0].steps.find(({ phase, role }) => phase === 'stock' && role === 'fit')
  const motion = receipts[0].steps.find(({ phase, role }) => phase === 'stock' && role === 'motion')
  assert.ok(Math.min(fit.endMs, motion.endMs) > Math.max(fit.startMs, motion.startMs))
  const bars = await steps.locator('.timing-bar').evaluateAll((items) => items.map((bar) => ({
    left: parseFloat(bar.style.left), width: parseFloat(bar.style.width),
  })))
  const scale = Math.max(...receipts[0].steps.map(({ endMs }) => endMs))
  assert.ok(Math.abs(bars[1].left - fit.startMs / scale * 100) < 0.01)
  assert.ok(Math.abs(bars[1].width - (fit.endMs - fit.startMs) / scale * 100) < 0.01)
  await steps.nth(1).press('Space')
  assert.match(await page.locator('#trace-detail').textContent(), /inspect.*Stock.*Attempt 1/s)
  assert.match(await page.locator('#trace-detail').textContent(), new RegExp(fit.artifactDigest))
  const code = page.locator('#source-code [aria-current="true"]')
  assert.equal(await code.getAttribute('data-line'), String(fit.line))
  assert.equal(await code.textContent(), receipts[0].source.split('\n')[fit.line - 1])
  assert.match(await page.locator('#trace-location').textContent(), new RegExp('vent.orc:' + fit.line + ':' + fit.column))
  await button(page, 'Release · pure decision').click()
  assert.match(await page.locator('#trace-detail').textContent(), /Pure decision/)
}

async function assertComparison(page, mode) {
  await button(page, '15°').click()
  const stock = await state(page)
  const stockFrame = mode === 'webgl' ? await pixels(page) : null
  const stockSize = stockFrame && await wide(page).boundingBox()
  await button(page, 'Revised arm').click()
  await ready(page)
  const revised = await state(page)
  assert.equal(revised.variant, 'revision')
  assert.deepEqual([revised.angle, revised.leg, revised.lift, revised.shaft], [stock.angle, stock.leg, stock.lift, stock.shaft])
  if (stockFrame) {
    const { width, height } = await wide(page).boundingBox()
    assert.deepEqual([width, height], [stockSize.width, stockSize.height], 'The scene keeps its framing across arms')
    assert.notEqual(await pixels(page), stockFrame, 'WebGL draws the substituted arm at the shared angle')
    const outline = page.getByRole('checkbox', { name: 'Stock outline' })
    const compared = await pixels(page)
    await outline.uncheck()
    assert.notEqual(await pixels(page), compared, 'The outline toggle changes the rendered comparison')
    await outline.check()
  }
  await button(page, '30°').click()
  assert.ok(Math.abs((await state(page)).lift - 400) < 2)
  if (stockFrame) {
    await page.screenshot({ path: join(captures, 'revised-open.png') })
    await assertCamera(page)
  }
  await assertReturn(page)
  await button(page, 'Jump to open pose').press('Space')
  assert.equal((await state(page)).angle, 30)
  await button(page, 'Jump to closed pose').press('Space')
  assert.equal((await state(page)).angle, 0)
  assert.equal(sha256(await download(page, 'Download released GLB')), receipts[0].releasedSha)
  assert.deepEqual(JSON.parse(await download(page, 'Download receipt')), receipts[0])
}

async function assertInstallations(page) {
  const select = page.locator('#installation')
  await select.selectOption('1')
  await ready(page)
  assert.equal((await state(page)).runId, receipts[1].runId)
  const clearFrame = await wide(page).isVisible() ? await pixels(page) : null
  assert.equal(sha256(await download(page, 'Download released GLB')), receipts[1].releasedSha)
  const stale = await select.evaluate((chooser) => {
    function selectNext(value) {
      chooser.value = value
      chooser.dispatchEvent(new Event('change', { bubbles: true }))
    }
    selectNext('0')
    selectNext('2')
    return document.querySelector('#downloads a[href][download$=".glb"]') !== null
  })
  assert.equal(stale, false)
  await ready(page)
  assert.equal((await state(page)).runId, receipts[2].runId)
  if (clearFrame) assert.notEqual(await pixels(page), clearFrame, 'WebGL finishes on the selected installation')
  assert.deepEqual(JSON.parse(await download(page, 'Download receipt')), receipts[2])
  assert.equal(await page.locator('#downloads a[href]').count(), 1)
  assert.match(await page.locator('#downloads').textContent(), /Hold/)
}

async function geometry(page) {
  const box = await page.evaluate(() => ({
    height: innerHeight,
    width: innerWidth,
    pageWidth: document.documentElement.scrollWidth,
    angle: document.querySelector('#angle').getBoundingClientRect().top,
    wideEnd: document.querySelector('.views > figure:not([hidden])').getBoundingClientRect().bottom,
    detail: document.querySelector('.projection').getBoundingClientRect().top,
    trace: document.querySelector('#recording').getBoundingClientRect().top,
  }))
  assert.ok(box.pageWidth <= box.width, 'Horizontal overflow')
  assert.ok(box.angle < box.height && box.detail < box.trace, 'Mechanism and controls go before evidence')
  if (box.width < 761) assert.ok(box.wideEnd <= box.detail, 'The aligned end view immediately follows the wide view')
}

async function assertHoldSource() {
  // The default recorded briefs cannot produce this hold. Change only the browser fixture.
  const receipt = { ...receipts[0], decision: 'hold', reason: 'failed-premise', releasedSha: null }
  const encoded = JSON.stringify({ receipts: [receipt], assets }).replaceAll('<', '\\u003c')
  const fixture = join(captures, 'decision-fixture.html')
  const transfer = /(<script id="vent-data" type="application\/json">).*?(<\/script>)/s
  await writeFile(fixture, html.replace(transfer, (_, openTag, closeTag) => openTag + encoded + closeTag))
  const page = await open({ width: 1440, height: 900 }, false, { location: pathToFileURL(fixture).href, webgl: false })
  await button(page, 'Hold · pure decision').click()
  const selected = page.locator('#source-code [aria-current="true"]')
  const line = await selected.textContent()
  assert.match(line, /^\s*\(hold history "failed-premise"\)/)
  const number = receipt.source.split('\n').indexOf(line) + 1
  assert.equal(await page.locator('#trace-location').textContent(),
    'workflows/vent/vent.orc:' + number + ':' + (line.indexOf('(hold') + 1))
  await page.context().close()
}

async function assertMeasuredGap(recording) {
  const page = await open({ width: 1440, height: 900 }, false, { location: pathToFileURL(recording).href, webgl: false })
  const fit = await page.locator('#vent-data').evaluate((data) => JSON.parse(data.textContent).receipts[0].stock.fit)
  assert.equal(fit.reason, 'violation')
  assert.equal(fit.metrics.contact, 'clear')
  const { lower, upper } = fit.metrics.studs[0]
  assert.ok(lower > 0 && upper < 3)
  assert.match(await page.locator('#stage-title').textContent(), /[Mm]easured clearance.*below 3 mm/)
  assert.equal((await state(page)).angle, 0)
  assert.equal(await button(page, 'Jump to open pose').isVisible(), true)
  await page.context().close()
}

try {
  await assertMeasuredGap(single)
  await assertHoldSource()
  for (const mode of ['webgl', 'disabled', 'lost']) {
    const desktop = await open({ width: 1440, height: 900 }, false, { webgl: mode !== 'disabled' })
    if (mode === 'lost') await loseContext(desktop)
    assert.equal(await wide(desktop).isVisible(), mode === 'webgl', 'Wide render selected for ' + mode)
    assert.equal(await desktop.locator('#elevation').isVisible(), mode !== 'webgl')
    await geometry(desktop)
    await desktop.screenshot({ path: join(captures, mode + '-contact.png') })
    await assertContact(desktop)
    await assertTrace(desktop)
    await assertComparison(desktop, mode)
    await assertInstallations(desktop)
    await desktop.context().close()
  }
  const mobile = await open({ width: 390, height: 844 }, true)
  await geometry(mobile)
  await mobile.screenshot({ path: join(captures, 'mobile-contact.png'), fullPage: true })
  await assertContact(mobile)
  await assertInstallations(mobile)
  await mobile.context().close()
  const animated = await open({ width: 390, height: 844 }, true, { reducedMotion: 'no-preference' })
  await assertAnimatedStop(animated)
  await animated.context().close()
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
}

const defaultBatch = dirname(source)
const trailing = join(defaultBatch, '03')
const originalTrailing = await report(trailing)
const firstSteps = (await report(join(defaultBatch, '01'))).steps
await rename(trailing, join(captures, 'displaced-member'))
const publishedBytes = await readFile(source)
await assert.rejects(showcase('--resume', defaultBatch), /Workshop publication has a missing member/)
assert.deepEqual(await readFile(source), publishedBytes)
await rename(source, join(captures, 'previous-publication.html'))
const incompleteStage = await mkdtemp(join(defaultBatch, '.workshop-'))
const incompleteHTML = join(incompleteStage, 'index.html')
const membership = join(defaultBatch, 'batch.json')
const saved = await readFile(membership)
await writeFile(incompleteHTML, 'interrupted first publication')
await assert.rejects(showcase('--resume', defaultBatch), /Workshop publication has a missing member/)
await assert.rejects(access(trailing), { code: 'ENOENT' })
await assert.rejects(access(source), { code: 'ENOENT' })
assert.deepEqual(await readFile(membership), saved)
assert.equal(await readFile(incompleteHTML, 'utf8'), 'interrupted first publication')
// Restore the layout a fresh batch has just before launching its last member.
await rm(incompleteHTML)
await rmdir(incompleteStage)
assert.equal(published(await showcase('--resume', defaultBatch)), source)
assert.notEqual((await report(trailing)).run.run_id, originalTrailing.run.run_id)
assert.deepEqual((await report(join(defaultBatch, '01'))).steps, firstSteps)
const republished = await readFile(source)
await writeFile(membership, Buffer.concat([saved, Buffer.from('\n')]))
await assert.rejects(showcase('--resume', defaultBatch), /Changed workshop membership or bindings/)
assert.deepEqual(await readFile(source), republished)
await writeFile(membership, saved)

const batch = dirname(single)
const member = join(batch, '01')
const before = await report(member)
const beforeHTML = await readFile(single)
const memo = resolve(before.run.run_root, 'memo.jsonl')
const beforeMemo = await readFile(memo)
await rename(brief, join(captures, 'moved-input.json'))
const stage = await mkdtemp(join(batch, '.workshop-'))
const staged = join(stage, 'index.html')
await writeFile(staged, 'interrupted write')
const link = join(batch, '.workshop-link01')
await symlink(resolve(stage), link)
await assert.rejects(showcase('--resume', batch), /Unexpected workshop member/)
await rm(link)
await rm(staged)
await symlink(resolve(single), staged)
await assert.rejects(showcase('--resume', batch), /Unexpected workshop member/)
await rm(staged)
const unexpected = join(stage, 'unexpected')
await writeFile(unexpected, 'foreign bytes')
await assert.rejects(showcase('--resume', batch), /Unexpected workshop member/)
await rm(unexpected)
await writeFile(staged, 'interrupted write')
assert.equal(published(await showcase('--resume', resolve(batch))), single)
assert.deepEqual(await readFile(memo), beforeMemo)
assert.deepEqual(await readFile(single), beforeHTML)
const evidence = before.run.workflow_outputs.checks[0].measurement.path
await writeFile(evidence, Buffer.concat([await readFile(evidence), Buffer.from('\n')]))
await assert.rejects(showcase('--resume', batch), /Artifact digest mismatch/)
assert.deepEqual(await readFile(single), beforeHTML)
console.log('Verified offline contact and comparison, recorded ORC steps, eligible downloads and unchanged-run recovery')
