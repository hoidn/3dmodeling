import assert from 'node:assert/strict'
import { buildVent } from '../src/vent/build.js'
import { fit } from '../src/vent/fit.js'
import { motion } from '../src/vent/motion.js'
import { form, roofs, summarize } from '../src/shared/arm.js'

export const controlPoints = {
  east: [[90, 52], [150, 52], [210, 0]],
  west: [[150, 0], [210, -52], [240, -52]],
  both: [[90, 52], [150, 52], [210, -52], [240, -52]],
}

export async function inspectSharedControls() {
  const briefs = roofs()
  const stock = await buildVent()
  const cases = [{ name: 'stock', stations: null, bytes: stock }]
  for (const [name, pairs] of Object.entries(controlPoints)) {
    const submission = pairs.map(([s, h]) => ({ s, h }))
    const formed = form(submission)
    assert.ok(formed.stations, name + ' control did not form: ' + formed.reason)
    cases.push({ name, stations: formed.stations, bytes: await buildVent(formed.stations) })
  }
  return Promise.all(cases.map(async ({ name, stations, bytes }) => {
    const [east, west, movement] = await Promise.all([
      fit(bytes, briefs[0]), fit(bytes, briefs[1]),
      motion(bytes, briefs[0], stations && { stock, stations }),
    ])
    return {
      name, stations, bytes, east, west, movement,
      eastSummary: summarize('east', east), westSummary: summarize('west', west),
      motionSummary: summarize('motion', movement),
    }
  }))
}
