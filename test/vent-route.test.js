import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { roundArm, route } from '../src/vent/route.js'
import { buildVent } from '../src/vent/build.js'
import { fit } from '../src/vent/fit.js'
import { motion } from '../src/vent/motion.js'

async function brief(name) {
  return JSON.parse(await readFile(new URL(`../examples/vent/${name}.json`, import.meta.url), 'utf8'))
}

test('roundArm simplifies straight runs and preserves both terminals', () => {
  assert.deepEqual(roundArm([[0, 0], [40, 0], [100, 0], [320, 0]]), [[0, 0, 0], [320, 0, 0]])
  const rounded = roundArm([[0, 0], [40, 0], [60, 35], [100, 35]])
  assert.ok(rounded)
  assert.deepEqual(rounded[0], [0, 0, 0])
  assert.deepEqual(rounded.at(-1), [100, 35, 0])
  assert.ok(rounded.length > 4)
  const trim = 12 * Math.tan(Math.atan2(35, 20) / 2)
  assert.ok(trim < 10)
  assert.ok(Math.abs(rounded[1][0] - (40 - trim)) < 1e-9)
  assert.ok(Math.abs(rounded.at(-2)[0] - (60 + trim)) < 1e-9)
  assert.ok(rounded.every((station, index) => !index || Math.hypot(
    station[0] - rounded[index - 1][0], station[1] - rounded[index - 1][1]) > 0))
  for (let i = 1; i < rounded.length; i++) {
    assert.ok(rounded[i][0] > rounded[i - 1][0])
    assert.ok(Math.abs(rounded[i][2] - rounded[i - 1][2]) <= 8 + 1e-9)
    const chord = Math.atan2(rounded[i][1] - rounded[i - 1][1],
      rounded[i][0] - rounded[i - 1][0]) * 180 / Math.PI
    assert.ok(Math.abs(chord - (rounded[i][2] + rounded[i - 1][2]) / 2) < 1e-8)
  }
  assert.ok(Math.abs(rounded[1][2]) < 1e-9)
  assert.ok(Math.abs(rounded.at(-2)[2]) < 1e-9)
})

test('roundArm rejects degenerate spans, reversals, overlapping trims and excessive turns', () => {
  for (const points of [
    [], [[0, 0]], [[0, 0], [0, 0]], [[0, 0], [20, 10], [10, 20]],
    [[0, 0], [30, 0], [20, 10]], [[0, 0], [20, 0], [20.01, 1]],
    [[0, 0], [20, 0], [25, 8.660254037844386], [35, 8.660254037844386]],
    [[0, 0], [10, 0], [10, 20]], [[0, 0], [10, 0], [11, 10]], [[0, 0], [40, ,], [320, 0]],
  ]) assert.equal(roundArm(points), null, JSON.stringify(points))
})

test('roundArm keeps a shared tangent once and rejects rounded spans without increasing s', () => {
  const touching = roundArm([[0, 0], [20, 0], [20 + 4 * Math.sqrt(3), 12], [46, 12]])
  assert.ok(touching)
  assert.deepEqual(touching[0].slice(0, 2), [0, 0])
  assert.deepEqual(touching.at(-1).slice(0, 2), [46, 12])
  assert.equal(touching.filter(([s, h]) => Math.hypot(s - (20 + 2 * Math.sqrt(3)), h - 6) < 1e-8).length, 1)
  assert.ok(touching.every((station, i) => station.every(Number.isFinite) &&
    (!i || station[0] > touching[i - 1][0])))

  const nearVertical = [[100, 0], [100 + 64 * Number.EPSILON, 8], [120, 8 + 20 / Math.sqrt(3)]]
  assert.equal(roundArm(nearVertical), null)
})

test('route is bounded and deterministic, and its decoded revision passes both checks', async () => {
  const twin = await brief('twin')
  const result = route(twin)
  assert.deepEqual(route(twin), result)
  assert.equal(result.found, true)
  assert.ok(result.explored <= result.settings.stateLimit)
  assert.ok(result.settings.edgeChecks <= result.settings.edgeCheckLimit)
  assert.equal(result.settings.roundingAttempts, 1)
  assert.equal(result.stations[0][0], 0)
  assert.equal(result.stations[0][1], 0)
  assert.equal(result.stations.at(-1)[0], 320)
  assert.equal(result.stations.at(-1)[1], 0)
  assert.ok(result.stations.length - 1 <= 166)
  assert.ok(result.stations.every((station, index) => !index || station[0] > result.stations[index - 1][0]))
  assert.ok(result.stations.every(([, h]) => Math.abs(h) <= twin.blank + 1e-9))
  assert.ok(result.margin >= 0)

  const stock = await buildVent()
  const revision = await buildVent(result.stations)
  const [measured, clearance] = await Promise.all([
    motion(revision, twin, { stock, stations: result.stations }), fit(revision, twin),
  ])
  assert.equal(measured.passed, true, JSON.stringify(measured))
  assert.equal(clearance.reason, 'clear', JSON.stringify(clearance))
  assert.ok(clearance.metrics.studs.every(({ lower }) => lower >= 3))
})

test('route exhaustion and measured angle changes are data dependent', async () => {
  const narrow = await brief('narrow')
  assert.equal(route(narrow).found, false)
  const twin = await brief('twin')
  const perturbed = { ...twin, studs: [{ ...twin.studs[0], angle: 12 }, twin.studs[1]] }
  const [stockTwin, stockPerturbed] = await Promise.all([buildVent(), buildVent()])
  const [fitTwin, fitPerturbed] = await Promise.all([
    fit(stockTwin, twin), fit(stockPerturbed, perturbed),
  ])
  assert.notEqual(fitTwin.metrics.contactWitness.angle, fitPerturbed.metrics.contactWitness.angle)
  const changed = route(perturbed)
  assert.equal(changed.found, true)
  assert.notDeepEqual(changed.stations, route(twin).stations)
  const revision = await buildVent(changed.stations)
  assert.equal((await motion(revision, perturbed, { stock: stockPerturbed, stations: changed.stations })).passed, true)
  assert.equal((await fit(revision, perturbed)).reason, 'clear')
})

test('a long direct edge crosses a forbidden arc although both endpoints are safe', async () => {
  const twin = await brief('twin')
  const [first, second] = twin.studs
  const distances = (s, h, stud) => {
    const values = Array.from({ length: 121 }, (_, i) => i === 120 ? 30 : i / 4)
    return Math.min(...values.map((angle) => Math.hypot(
      s - stud.radius * Math.cos((stud.angle - angle) * Math.PI / 180),
      h - stud.radius * Math.sin((stud.angle - angle) * Math.PI / 180))))
  }
  assert.ok([first, second].every((stud) => distances(0, 0, stud) >= 24.25))
  assert.ok([first, second].every((stud) => distances(320, 0, stud) >= 24.25))
  const direct = await buildVent([[0, 0, 0], [320, 0, 0]])
  assert.equal((await fit(direct, twin)).reason, 'violation')
  const planned = route(twin)
  assert.ok(planned.found)
  assert.ok(planned.stations.length > 2)
})
