import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const root = 'runs/doorway'
const poseCount = 181
const passCount = 3
const viewport = { width: 1440, height: 900 }
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function checkPasses(passes) {
  assert.equal(passes.length, passCount, 'Expected three timed passes')
  for (const { intervalsMs } of passes) {
    assert.equal(intervalsMs.length, poseCount - 1, 'Expected 180 intervals between 181 poses')
    assert.ok(intervalsMs.every((ms) => Number.isFinite(ms) && ms > 0), 'Invalid frame interval')
  }
}

function requireHardware({ api, renderer }) {
  const angleVulkan = /^ANGLE \((?:NVIDIA|AMD|Intel), Vulkan \d+\.\d+\.\d+ \(([^,\r\n]+)\), [a-z][^(),\r\n]*\)$/i
  const deviceId = /^([a-z\d].*) \(0x([\da-f]{4,8})\)$/i
  const adapter = angleVulkan.exec(renderer)?.[1]
  const [, name, id] = deviceId.exec(adapter ?? '') ?? []
  const placeholder = /^(?:device|gpu|adapter)$|\b(?:unknown|unidentified|generic)\b/i
  const software = /swiftshader|llvmpipe|lavapipe|softpipe|software|warp/i
  const identified = Number.parseInt(id, 16) > 0 && !placeholder.test(name.trim())
  assert.ok(api?.startsWith('WebGL 2.0') && identified && !software.test(renderer),
    'Expected hardware WebGL 2 through ANGLE Vulkan, got ' + JSON.stringify({ api, renderer }))
}

const webgl2 = 'WebGL 2.0 (OpenGL ES 3.0 Chromium)'
for (const renderer of [
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 (llvmpipe (0x00002C02)), NVIDIA)',
  'ANGLE (Unknown, Vulkan 1.3.0 (Unknown Device), Unknown)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 (Unknown Device), NVIDIA)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 (Unknown Device (0x00002C02)), NVIDIA)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 ((0x00002C02)), NVIDIA)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 (GPU (0x00002C02)), NVIDIA)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 (NVIDIA GeForce RTX 5080 (0x00000000)), NVIDIA)',
  'ANGLE (NVIDIA, Vulkan 1.3.0 (NVIDIA GeForce RTX 5080), NVIDIA)',
  'ANGLE (NVIDIA, Vulkan 1',
  null,
]) {
  assert.throws(() => requireHardware({ api: webgl2, renderer }), /hardware WebGL 2/)
}

assert.doesNotThrow(() => requireHardware({
  api: webgl2,
  renderer: 'ANGLE (NVIDIA, Vulkan 1.4.351 (NVIDIA NVIDIA GeForce RTX 5080 (0x00002C02)), NVIDIA)',
}))

function verifiedCases(html) {
  const section = /(<script id="doorway-data" type="application\/json">)([^<]+)(<\/script>)/.exec(html)
  assert.ok(section, 'Build the ordinary viewer with npm run build')
  const data = JSON.parse(section[2])
  assert.ok(!Object.hasOwn(data, 'receipt'), 'Use the ordinary viewer from npm run build')
  assert.deepEqual(data.cases.map(({ fixture, variant }) => fixture + '/' + variant).sort(),
    ['centered/clean', 'centered/missing', 'centered/sealed', 'offset/clean', 'offset/missing', 'offset/sealed'])
  for (const entry of data.cases) {
    for (const kind of ['dense', 'environment', 'collision']) {
      const digest = entry.assets[kind]
      const glb = Buffer.from(data.assets[digest], 'base64')
      assert.equal(sha256(glb), digest)
      assert.equal(digest, entry.report.exports[kind].sha256)
    }
  }
  return { section, data }
}

async function measure(page) {
  const info = await page.evaluate(() => {
    const gl = document.querySelector('#walk').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    return {
      api: gl?.getParameter(gl.VERSION),
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
      buffer: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
      viewport: { width: innerWidth, height: innerHeight },
      dpr: devicePixelRatio,
    }
  })
  requireHardware(info)
  assert.deepEqual(info.viewport, viewport)
  assert.equal(info.dpr, 1)

  const { controls, passes, draws, glError } = await page.evaluate(async ({ poseCount, passCount }) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done))
    const step = (i) => doorway.setPose([3, 1.6, (4 + 52 * i / (poseCount - 1)) / 10])
    const controls = step(0)
    const passes = []
    for (let pass = 0; pass <= passCount; pass++) {
      step(0)
      let previous = await frame()
      const intervalsMs = []
      for (let i = 1; i < poseCount; i++) {
        step(i)
        const next = await frame()
        intervalsMs.push(next - previous)
        previous = next
      }
      if (pass === 0) continue
      const sorted = intervalsMs.slice().sort((a, b) => a - b)
      const percentile = (rank) => sorted[Math.ceil(rank * sorted.length) - 1]
      passes.push({ intervalsMs, p50Ms: percentile(.50), p95Ms: percentile(.95) })
    }

    // setPose renders synchronously. Instrument only the three extra renders.
    const gl = document.querySelector('#walk').getContext('webgl2')
    let calls, triangles
    for (const method of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced']) {
      const draw = gl[method]
      gl[method] = function (...args) {
        const count = args[method.startsWith('drawArrays') ? 2 : 1]
        const instances = method.endsWith('Instanced') ? args.at(-1) : 1
        calls++
        if (args[0] === gl.TRIANGLES) triangles += count * instances / 3
        return draw.apply(this, args)
      }
    }
    const draws = [0, (poseCount - 1) / 2, poseCount - 1].map((i) => {
      calls = triangles = 0
      const { camera } = step(i)
      return { camera, calls, triangles }
    })
    return { controls, passes, draws, glError: gl.getError() }
  }, { poseCount, passCount })
  assert.equal(glError, 0)
  checkPasses(passes)
  assert.deepEqual(controls.drawingBuffer, info.buffer)
  assert.deepEqual([controls.fixture, controls.variant, controls.probe, controls.direction, controls.overlay],
    ['centered', 'clean', 'door', 'forward', false])
  assert.deepEqual(draws.map(({ camera }) => camera), [[3, 1.6, .4], [3, 1.6, 3], [3, 1.6, 5.6]])
  assert.ok(draws.every(({ calls, triangles }) => calls > 0 && triangles > 0), 'No submitted geometry counted')
  return { info, controls, passes, draws }
}

async function measureCopy(browser, path) {
  const url = pathToFileURL(path).href
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, offline: true,
    serviceWorkers: 'block', reducedMotion: 'reduce' })
  const errors = []
  try {
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.route('**/*', (route) => {
      const target = route.request().url()
      if (target === url || target.startsWith('data:') || target.startsWith('blob:')) return route.continue()
      errors.push('Unexpected request: ' + target)
      return route.abort()
    })
    await page.goto(url)
    await page.waitForFunction(() => window.doorway?.getState().ready)
    await page.locator('[data-variant="clean"]').click()
    await page.waitForFunction(() => window.doorway.getState().phase === 'finished')
    const measured = await measure(page)
    assert.deepEqual(errors, [])
    return measured
  } finally {
    await page.close()
  }
}

const executablePath = process.env.CHROMIUM_PATH
assert.ok(executablePath, 'Set CHROMIUM_PATH to a local headless Chromium executable')
const html = await readFile(join(root, 'index.html'), 'utf8')
const { section, data } = verifiedCases(html)
const entry = data.cases.find(({ fixture, variant }) => fixture === 'centered' && variant === 'clean')
const { environment, dense, collision } = entry.assets
assert.notEqual(environment, dense)
entry.assets.environment = dense
const denseHtml = html.slice(0, section.index) + section[1] +
  JSON.stringify(data).replaceAll('<', '\\u003c') + section[3] + html.slice(section.index + section[0].length)

const scratch = await mkdtemp(join(tmpdir(), 'doorway-frames-'))
try {
  const path = join(scratch, 'index.html')
  const browser = await chromium.launch({
    executablePath,
    args: ['--disable-dev-shm-usage', '--disable-background-networking', '--enable-gpu',
      '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface'],
  })
  try {
    await writeFile(path, html)
    const clean = await measureCopy(browser, path)
    await writeFile(path, denseHtml)
    const reference = await measureCopy(browser, path)
    assert.deepEqual(reference.info, clean.info, 'Drawing buffer, viewport or renderer changed')
    assert.deepEqual(reference.controls, clean.controls, 'Camera or rendering controls changed')
    const output = join(await mkdtemp(join(root, 'frames-')), 'timing.json')
    const results = {
      inputSha256: sha256(html), browser: browser.version(), info: clean.info, controls: clean.controls,
      route: { poseCount, start: [3, 1.6, .4], end: [3, 1.6, 5.6], warmupPasses: 1, passCount },
      collisionSha256: collision,
      meshes: { clean: { sha256: environment, passes: clean.passes, draws: clean.draws },
        dense: { sha256: dense, passes: reference.passes, draws: reference.draws } },
    }
    await writeFile(output, JSON.stringify(results, null, 2) + '\n')
    console.log(results.browser, results.info)
    console.log('Frame intervals and draw counts in ' + resolve(output))
  } finally {
    await browser.close()
  }
} finally {
  await rm(scratch, { force: true, recursive: true })
}
