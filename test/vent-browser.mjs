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

const browser = await chromium.launch({
  executablePath, args: ['--disable-webgl', '--no-sandbox', '--disable-dev-shm-usage'],
})
const failures = []
const state = (page) => page.evaluate(() => ventWorkshop.getState())
const ready = (page) => page.waitForFunction(() => window.ventWorkshop?.getState().ready)
const button = (page, name) => page.getByRole('button', { name, exact: true })

async function open(viewport, mobile, location = url) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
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
  page.on('pageerror', (error) => failures.push(error.stack))
  page.on('crash', () => failures.push('Page crashed'))
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text())
  })
  await page.goto(location)
  await ready(page)
  return page
}

async function download(page, name) {
  const pending = page.waitForEvent('download')
  await page.getByRole('link', { name, exact: true }).click()
  const file = await pending
  assert.equal(await file.failure(), null)
  return readFile(await file.path())
}

async function assertReturn(page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  await button(page, 'Play opening and return').press('Space')
  await page.clock.runFor(1800)
  const returning = await state(page)
  assert.equal(returning.leg, 'return')
  assert.ok(returning.angle > 0 && returning.angle < 30)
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
  assert.equal(Number(await page.locator('#gap-plot').getAttribute('data-angle')), contact)
  assert.match(await page.locator('#gap-plot').getAttribute('aria-label'), /0 mm.*3 mm/)
  assert.match(await page.locator('#end-view').getAttribute('aria-label'), /[Cc]ontact/)
  const painted = await page.locator('canvas').evaluateAll((canvases) => canvases.filter((canvas) => !canvas.hidden)
    .map((canvas) => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return true
      const pixels = new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer)
      return pixels.some((pixel) => pixel !== pixels[0])
    }))
  assert.ok(painted.length >= 3 && painted.every(Boolean))
  await button(page, 'Replay to contact').press('Space')
  assert.equal((await state(page)).angle, contact)
  await page.locator('#angle').focus()
  await page.locator('#angle').press('ArrowRight')
  assert.ok((await state(page)).angle > contact)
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

async function assertComparison(page) {
  await button(page, '15°').click()
  const stock = await state(page)
  await button(page, 'Revised arm').click()
  await ready(page)
  const revised = await state(page)
  assert.equal(revised.variant, 'revision')
  assert.deepEqual([revised.angle, revised.leg, revised.lift, revised.shaft], [stock.angle, stock.leg, stock.lift, stock.shaft])
  await button(page, '30°').click()
  assert.ok(Math.abs((await state(page)).lift - 400) < 2)
  await page.screenshot({ path: join(captures, 'revised-open.png'), fullPage: true })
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
    detail: document.querySelector('#end-view').getBoundingClientRect().top,
    trace: document.querySelector('#recording').getBoundingClientRect().top,
  }))
  assert.ok(box.pageWidth <= box.width, 'Horizontal overflow')
  assert.ok(box.angle < box.height && box.detail < box.trace, 'Mechanism and controls go before evidence')
}

async function assertHoldSource() {
  // The default recorded briefs cannot produce this hold. Change only the browser fixture.
  const receipt = { ...receipts[0], decision: 'hold', reason: 'failed-premise', releasedSha: null }
  const encoded = JSON.stringify({ receipts: [receipt], assets }).replaceAll('<', '\\u003c')
  const fixture = join(captures, 'decision-fixture.html')
  const transfer = /(<script id="vent-data" type="application\/json">).*?(<\/script>)/s
  await writeFile(fixture, html.replace(transfer, (_, openTag, closeTag) => openTag + encoded + closeTag))
  const page = await open({ width: 1440, height: 900 }, false, pathToFileURL(fixture).href)
  await button(page, 'Hold · pure decision').click()
  const selected = page.locator('#source-code [aria-current="true"]')
  const line = await selected.textContent()
  assert.match(line, /^\s*\(hold history "failed-premise"\)/)
  const number = receipt.source.split('\n').indexOf(line) + 1
  assert.equal(await page.locator('#trace-location').textContent(),
    'workflows/vent/vent.orc:' + number + ':' + (line.indexOf('(hold') + 1))
  await page.context().close()
}

try {
  await assertHoldSource()
  const desktop = await open({ width: 1440, height: 900 }, false)
  await geometry(desktop)
  await desktop.screenshot({ path: join(captures, 'desktop-contact.png'), fullPage: true })
  await assertContact(desktop)
  await assertTrace(desktop)
  await assertComparison(desktop)
  await assertInstallations(desktop)
  const mobile = await open({ width: 390, height: 844 }, true)
  await geometry(mobile)
  await mobile.screenshot({ path: join(captures, 'mobile-contact.png'), fullPage: true })
  await assertContact(mobile)
  await assertInstallations(mobile)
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

const brief = join(captures, 'editable.json')
await copyFile('examples/vent/twin.json', brief)
const single = published(await showcase('--brief', brief))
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
