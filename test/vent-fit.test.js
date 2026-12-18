import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildVent } from '../src/vent/build.js'
import { fit, sweep } from '../src/vent/fit.js'
import { decodeVent } from '../src/vent/decode.js'
import { mutateGLB, removeWitness } from './vent-mutations.mjs'

const twin = { studs: [{ radius: 120, angle: 13 }, { radius: 215, angle: 23 }], blank: 53 }
const clear = { studs: [{ radius: 120, angle: -15 }, { radius: 215, angle: 40 }], blank: 53 }
const stock = await buildVent()
const threeStationStock = await buildVent([[0, 0, 0], [160, 0, 0], [320, 0, 0]])
const point = (radius, angle) => {
  const radians = angle * Math.PI / 180
  const p = [radius * Math.cos(radians), radius * Math.sin(radians)]
  return [p, p, p]
}
const at = (samples, angle) => samples.find((sample) => sample.angle === angle)
const clearCenter = [120 * Math.cos(-15 * Math.PI / 180), 120 * Math.sin(-15 * Math.PI / 180)]

function axleRimAt(bytes, x) {
  return mutateGLB(bytes, ({ positions }) => positions('Axle', (values) => {
    const rim = []
    for (let i = 0; i < values.length; i += 3) if (values[i] === 0.625) rim.push(i)
    assert.ok(rim.length)
    for (const offset of rim) values[offset] = Math.fround(x)
    values[rim[0] + 1] = Math.fround(clearCenter[1] / 1000)
    values[rim[0] + 2] = Math.fround(-clearCenter[0] / 1000)
  }))
}

function axleThresholdTriangle(bytes, order) {
  return mutateGLB(bytes, ({ primitive, read, write }) => {
    const axle = primitive('Axle')
    const position = axle.attributes.POSITION
    const normal = axle.attributes.NORMAL
    const color = axle.attributes.COLOR_0
    const positions = read(position)
    const normals = read(normal)
    const colors = read(color)
    const indices = read(axle.indices)
    const base = positions.length / 3
    const s = clearCenter[0], h = clearCenter[1]
    const points = [[s + 12.999975415, h], [s + 13.000036845, h], [s + 13.000036845, h + 0.00005]]
    for (const [u, v] of points) {
      positions.push(0.625, v / 1000, -u / 1000)
      normals.push(1, 0, 0)
      colors.push(1, 1, 1)
    }
    indices.push(...order.map((index) => base + index))
    write(position, positions)
    write(normal, normals)
    write(color, colors)
    write(axle.indices, indices)
  })
}

test('Axle boundary projection requires the exact plane and is index-order invariant', async () => {
  const previousFloat = Math.fround(0.625) - 2 ** -24
  const disjoint = axleRimAt(stock, previousFloat)
  const exact = axleRimAt(stock, 0.625)
  for (const bytes of [disjoint, exact]) {
    const decoded = await decodeVent(bytes)
    assert.equal(decoded.validation.errors, 0)
    assert.equal(decoded.validation.warnings, 0)
  }
  assert.equal((await fit(disjoint, clear)).reason, 'clear')
  const exactFit = await fit(exact, clear)
  assert.equal(exactFit.reason, 'violation')
  assert.equal(exactFit.metrics.contactWitness.angle, 0)
  assert.ok(exactFit.metrics.contactWitness.upper <= 0)

  const forwardBytes = axleThresholdTriangle(stock, [0, 1, 2])
  const cyclicBytes = axleThresholdTriangle(stock, [1, 2, 0])
  for (const bytes of [forwardBytes, cyclicBytes]) {
    const decoded = await decodeVent(bytes)
    assert.equal(decoded.validation.errors, 0)
    assert.equal(decoded.validation.warnings, 0)
  }
  const forward = await fit(forwardBytes, clear)
  const cyclic = await fit(cyclicBytes, clear)
  assert.equal(forward.reason, cyclic.reason)
  assert.equal(forward.reason, 'violation')
  const a = at(forward.metrics.studs[0].samples, 0).gap
  const b = at(cyclic.metrics.studs[0].samples, 0).gap
  assert.ok(Math.abs(a - b) <= 0.00001, `${a} differs from ${b}`)
})

test('decoded stock certifies fit, endpoints and the first contact bracket', async () => {
  const twinFit = await fit(stock, twin)
  assert.equal(twinFit.reason, 'violation')
  const { studs, firstContact } = twinFit.metrics
  for (const [angle, expected] of [[0, 8.99], [30, 8.20]]) {
    const minimum = Math.min(...studs.map(({ samples }) => at(samples, angle).gap))
    assert.ok(Math.abs(minimum - expected) <= 0.15, `${angle}° minimum ${minimum}`)
  }
  assert.ok(firstContact)
  assert.ok(firstContact.to - firstContact.from <= 0.01)
  assert.equal(firstContact.stud, 0)
  assert.ok(Math.abs((firstContact.from + firstContact.to) / 2 - 4.37) <= 0.1)
  assert.equal(twinFit.metrics.contact, 'confirmed')
  assert.ok(twinFit.metrics.contactWitness.upper <= 0)
  assert.ok(studs[0].samples.some(({ angle, gap }) => angle === 13 && gap <= 0))
  assert.ok(studs[1].samples.some(({ angle, gap }) => angle === 23 && gap <= 0))

  const reversed = await fit(stock, { ...twin, studs: twin.studs.slice().reverse() })
  for (const [index, source] of [[0, 1], [1, 0]]) {
    assert.deepEqual(reversed.metrics.studs[index].samples.map(({ angle, gap }) => [angle, gap]),
      studs[source].samples.map(({ angle, gap }) => [angle, gap]))
    assert.ok(reversed.metrics.studs[index].samples.every(({ stud }) => stud === index))
  }
  assert.equal((await fit(stock, clear)).reason, 'clear')
})

test('fit returns specific complete premise failures before clearance', async () => {
  const crossedArm = mutateGLB(threeStationStock, ({ positions }) => positions('Arm', (values) => {
    for (let i = 24; i < 48; i++) {
      values[i * 3] = Math.fround(0.625 + 0.008 * Math.cos(2 * Math.PI * (i % 24) / 24))
    }
  }))
  const [original, crossed] = await Promise.all([decodeVent(threeStationStock), decodeVent(crossedArm)])
  const originalArm = original.parts.Arm.geometry.attributes.position.array
  const crossedArmPositions = crossed.parts.Arm.geometry.attributes.position.array
  assert.deepEqual(crossedArmPositions.slice(0, 24 * 3), originalArm.slice(0, 24 * 3))
  assert.deepEqual(crossedArmPositions.slice(48 * 3, 72 * 3), originalArm.slice(48 * 3, 72 * 3))
  const cases = [
    [mutateGLB(stock, ({ node }) => { node('Shaft').translation = [0.005, 0, 0] }), 'pivot'],
    [removeWitness(stock, 'Grip'), 'missing-witness'],
    [mutateGLB(stock, ({ document }) => { document.animations.push(structuredClone(document.animations[0])) }), 'animation'],
    [crossedArm, 'axial-span'],
    [mutateGLB(threeStationStock, ({ positions }) => positions('Arm', (values) => {
      values[24 * 3] = Math.fround(Math.fround(0.625) - 2 ** -24)
    })), 'axial-span'],
    [mutateGLB(stock, ({ positions }) => positions('Rail', (values) => { values[0] = 0.625 })), 'axial-span'],
    [mutateGLB(stock, ({ positions }) => positions('Rail', (values) => { values[0] = 0.775 })), 'axial-span'],
  ]
  for (const [bytes, code] of cases) {
    const decoded = await decodeVent(bytes)
    assert.equal(decoded.validation.errors, 0)
    const result = await fit(bytes, twin)
    assert.equal(result.passed, false)
    assert.equal(result.reason, 'failed-premise')
    assert.equal(result.metrics.premise.code, code)
  }
  const unreadable = stock.slice(0, -4)
  await assert.rejects(fit(unreadable, twin))
  await assert.rejects(fit(unreadable, twin))
})

test('sweep measures filled triangles and degenerate projections', () => {
  const interior = [[[190, -20], [220, -20], [205, 20]]]
  const inside = sweep(interior, [{ radius: 200, angle: 0 }])
  assert.equal(inside.contact, 'confirmed')
  assert.ok(inside.contactWitness.gap <= -10)

  const lineAndPoint = [
    [[210, 0], [210, 0], [210, 20]],
    [[210, 0], [210, 0], [210, 0]],
  ]
  const degenerate = sweep(lineAndPoint, [{ radius: 200, angle: 0 }])
  assert.equal(degenerate.contact, 'unresolved')
  assert.ok(degenerate.studs[0].samples.every(({ gap, lower, upper }) =>
    Number.isFinite(gap) && lower <= gap && upper >= gap))
})

test('sweep finds a hit between coarse samples and treats exact tangencies as unresolved', () => {
  const halfway = point(209.999, 10.125)
  const struck = sweep([halfway], [{ radius: 200, angle: 10.25 }])
  assert.ok(at(struck.studs[0].samples, 0).gap > 0)
  assert.ok(at(struck.studs[0].samples, 0.25).gap > 0)
  assert.ok(at(struck.studs[0].samples, 0.125).upper <= 0)
  assert.equal(struck.contact, 'confirmed')
  assert.ok(struck.contactWitness.upper <= 0)
  assert.equal(struck.firstContact, null)
  assert.ok(struck.earlierUncertain)

  for (const [radius, reason, contact] of [[210, 'violation', 'unresolved'], [213, 'unresolved', 'clear']]) {
    const tangent = sweep([point(radius, 0)], [{ radius: 200, angle: 15 }])
    assert.equal(tangent.reason, reason)
    assert.equal(tangent.contact, contact)
    assert.equal(tangent.contactWitness, null)
  }
  const endpointTangent = [[200, -10], [200, -10], [200, -10]]
  const startsAtTangent = sweep([endpointTangent], [{ radius: 200, angle: 0 }])
  assert.ok(startsAtTangent.contactWitness.upper <= 0)
  assert.deepEqual(startsAtTangent.firstContact, { stud: 0, from: 0, to: startsAtTangent.contactWitness.angle })
  assert.ok(startsAtTangent.firstContact.to <= 0.01)
})

test('an earlier uncertain graze prevents a later hit from being called first contact', () => {
  const earlierGraze = point(210.000001, 0)
  const laterHit = point(209.9, 10)
  const result = sweep([earlierGraze, laterHit], [
    { radius: 200, angle: 5.13 }, { radius: 200, angle: 30 },
  ])
  assert.equal(result.firstContact, null)
  assert.ok(result.earlierUncertain)
  assert.ok(result.earlierUncertain.to < result.contactWitness.angle)
  assert.equal(result.earlierUncertain.stud, 0)
  assert.equal(result.contactWitness.stud, 1)
  assert.deepEqual(Object.keys(result.earlierUncertain).sort(), ['from', 'stud', 'to'])
  assert.ok(result.contactWitness.upper <= 0)
})
