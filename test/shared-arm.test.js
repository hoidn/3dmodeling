import assert from 'node:assert/strict'
import { test } from 'node:test'
import { form, roofs, summarize } from '../src/shared/arm.js'
import { inspectSharedControls } from './shared-controls.mjs'

test('both roofs are measured from decoded exports and summaries retain their witnesses', async () => {
  const results = await inspectSharedControls()
  assert.deepEqual(results.map(({ east, west }) => [east.reason, west.reason]), [
    ['violation', 'violation'], ['clear', 'violation'],
    ['violation', 'clear'], ['clear', 'clear'],
  ])
  for (const result of results) {
    assert.equal(result.movement.passed, true, JSON.stringify(result.movement))
    const { movement, motionSummary } = result
    assert.ok(Math.abs(movement.metrics.poses.find(({ angle }) => angle === 30).lift - 400) <= 2)
    assert.deepEqual(motionSummary.lifts_mm, [
      movement.metrics.poses.find(({ angle }) => angle === 0).lift,
      movement.metrics.poses.find(({ angle }) => angle === 15).lift,
      movement.metrics.poses.find(({ angle }) => angle === 30).lift,
      movement.metrics.poses.findLast(({ angle }) => angle === 30).lift,
      movement.metrics.poses.findLast(({ angle }) => angle === 15).lift,
      movement.metrics.poses.findLast(({ angle }) => angle === 0).lift,
    ])
    for (const [measurement, summary] of [[result.east, result.eastSummary], [result.west, result.westSummary]]) {
      assert.equal(summary.minimum_lower_mm[0], Math.min(...measurement.metrics.studs.map(({ lower }) => lower)))
      assert.equal(summary.stored_triangles[0], measurement.metrics.storedTriangles)
      assert.deepEqual(summary.mounts, measurement.metrics.studs.map(({ lower, upper, closest }) => ({
        angle_deg: closest.angle, lower_mm: lower, upper_mm: upper,
        s_mm: closest.point[0], h_mm: closest.point[1],
      })))
    }
    assert.deepEqual(result.motionSummary.min_h_mm, [Math.min(...movement.metrics.tube.centreline.map(([, h]) => h))])
    assert.deepEqual(result.motionSummary.max_h_mm, [Math.max(...movement.metrics.tube.centreline.map(([, h]) => h))])
    assert.equal(result.motionSummary.blank_mm[0], 53)
  }
})

test('roofs returns the fixed normalized East then West briefs', () => {
  assert.deepEqual(roofs(), [
    { studs: [{ radius: 135, angle: 11 }, { radius: 215, angle: 40 }], blank: 53 },
    { studs: [{ radius: 120, angle: -15 }, { radius: 225, angle: 24 }], blank: 53 },
  ])
})

test('form accepts one and six points and strips redundant collinear points', () => {
  const one = form([{ s: 160, h: 20 }])
  const sixPoints = [
    { s: 45, h: 5 }, { s: 90, h: 10 }, { s: 135, h: 15 },
    { s: 180, h: 15 }, { s: 225, h: 10 }, { s: 275, h: 5 },
  ]
  const six = form(sixPoints)
  assert.ok(one.stations)
  assert.deepEqual(one.stations[0], [0, 0, one.stations[0][2]])
  assert.deepEqual(one.stations.at(-1), [320, 0, one.stations.at(-1)[2]])
  assert.ok(six.stations)
  assert.ok(six.stations.every(([, h]) => Math.abs(h) <= 53))
  assert.equal(form([{ s: 120, h: 15 }, { s: 160, h: 20 }, { s: 200, h: 25 }]).stations.length,
    form([{ s: 120, h: 15 }, { s: 200, h: 25 }]).stations.length)
  assert.deepEqual(form([{ s: 120, h: 15 }, { s: 160, h: 20 }, { s: 200, h: 25 }]).stations,
    form([{ s: 120, h: 15 }, { s: 200, h: 25 }]).stations)
})

test('form rejects malformed points and rounded paths outside the workshop limits', () => {
  const invalid = [
    [], Array.from({ length: 7 }, (_, s) => ({ s: s + 1, h: 0 })),
    [{ s: Number.MAX_SAFE_INTEGER + 1, h: 0 }], [{ s: 0, h: 0 }], [{ s: 320, h: 0 }],
    [{ s: 100, h: 0 }, { s: 100, h: 1 }], [{ s: 120, h: 0 }, { s: 100, h: 1 }],
    [{ s: 100, h: 54 }], [{ s: 100, h: -54 }],
    [{ s: 50, h: 0 }, { s: 51, h: 1 }, { s: 52, h: 3 }],
    [{ s: 100, h: 0 }, { s: 101, h: 4 }],
  ]
  for (const points of invalid) assert.equal(form(points).stations, null, JSON.stringify(points))
  for (const points of [null, {}, [{ s: 100.5, h: 0 }], [{ s: 100, h: 0, extra: true }]]) {
    assert.equal(form(points).stations, null)
  }
  const sparse = Array(1)
  assert.equal(form(sparse).stations, null)
  assert.equal(form(sparse).reason, 'invalid-proposal')
  assert.equal(form([{ s: 50, h: 0 }, { s: 51, h: 1 }, { s: 52, h: 3 }]).reason, 'unformable-arm')
  assert.equal(form([{ s: 100, h: 54 }]).reason, 'invalid-proposal')
})

test('summarize preserves failed premises and rejects missing repairable measures', () => {
  assert.equal(summarize('east', { passed: false, reason: 'failed-premise', metrics: {} }).reason, 'failed-premise')
  assert.throws(() => summarize('east', { passed: true, reason: 'failed-premise', metrics: {} }), /inconsistent fit outcome/)
  assert.throws(() => summarize('east', { passed: true, reason: 'clear', metrics: {} }), /missing fit measures/)
  assert.throws(() => summarize('west', { passed: false, reason: 'violation', metrics: {} }), /missing fit measures/)
  assert.throws(() => summarize('motion', { passed: true, reason: 'pass', metrics: {} }), /missing motion measures/)
  assert.throws(() => summarize('motion', {
    passed: true, reason: 'pass', metrics: {
      tube: { centreline: [[0, 0, 0]] }, storedTriangles: 1,
      poses: [{ angle: 0, lift: 0 }, { angle: 15, lift: 207 }, { angle: 30, lift: 400 }, { angle: 0, lift: 0 }],
    },
  }), /missing motion measures/)
  const failedMotion = summarize('motion', {
    passed: false, reason: 'motion-quality', metrics: { storedTriangles: 10 },
  })
  assert.equal(failedMotion.reason, 'motion-quality')
  assert.equal(failedMotion.passed, false)
  assert.deepEqual(failedMotion.lifts_mm, [])
  const poses = [
    { angle: 0, lift: 0 }, { angle: 15, lift: 207 }, { angle: 30, lift: 400 },
    { angle: 15, lift: 207 }, { angle: 0, lift: 0 },
  ]
  assert.throws(() => summarize('motion', {
    passed: true, reason: 'pass', metrics: { poses, storedTriangles: 10 },
  }), /missing motion measures/)
  const tubeOnly = summarize('motion', {
    passed: false, reason: 'motion-quality', metrics: {
      tube: { centreline: [[0, 10, 0], [320, -5, 0]] }, storedTriangles: 10,
    },
  })
  assert.deepEqual(tubeOnly.min_h_mm, [-5])
  assert.deepEqual(tubeOnly.max_h_mm, [10])
  assert.deepEqual(tubeOnly.lifts_mm, [])
  const posesOnly = summarize('motion', {
    passed: false, reason: 'motion-quality', metrics: { poses, storedTriangles: 10 },
  })
  assert.deepEqual(posesOnly.lifts_mm, [0, 207, 400, 400, 207, 0])
  assert.deepEqual(posesOnly.min_h_mm, [])
  assert.throws(() => summarize('north', { passed: true, reason: 'clear', metrics: {} }), /unknown role/)
})
