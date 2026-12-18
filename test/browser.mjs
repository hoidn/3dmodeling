import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const executablePath = process.env.CHROMIUM_PATH
assert.ok(executablePath, 'Set CHROMIUM_PATH to a local Chromium executable')
const captures = await mkdtemp('runs/doorway/browser-')
const copy = join(captures, 'portable.html')
await copyFile('runs/doorway/index.html', copy)
const url = pathToFileURL(copy).href
console.log('Browser proof in ' + captures)

const browser = await chromium.launch({
  executablePath,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
})
const failures = []

async function open(viewport, mobile = false) {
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
  for (const control of await page.locator('button, select, #overlay').all()) {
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
  const { cases } = JSON.parse(await desktop.locator('#doorway-data').textContent())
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
  await mobile.locator('#evidence summary').click()
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 320)
  await mobile.screenshot({ path: join(captures, 'mobile-evidence.png'), fullPage: true })
  await mobile.context().close()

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
