import { validateBrief } from '../vent/brief.js'
import { roundArm } from '../vent/route.js'

const blank = 53
const sites = [
  { studs: [{ radius: 135, angle: 11 }, { radius: 215, angle: 40 }], blank },
  { studs: [{ radius: 120, angle: -15 }, { radius: 225, angle: 24 }], blank },
]
const invalidProposal = () => ({ stations: null, reason: 'invalid-proposal' })
const unformableArm = () => ({ stations: null, reason: 'unformable-arm' })
const finite = Number.isFinite

export function roofs() {
  return sites.map(validateBrief)
}

function pointRecord(point) {
  return point && typeof point === 'object' && !Array.isArray(point) &&
    Reflect.ownKeys(point).length === 2 && Object.hasOwn(point, 's') && Object.hasOwn(point, 'h') &&
    Number.isSafeInteger(point.s) && Number.isSafeInteger(point.h) && point.s > 0 && point.s < 320 &&
    Math.abs(point.h) <= blank
}

function validPoints(points) {
  for (const point of points) if (!pointRecord(point)) return false
  return true
}

export function form(points) {
  if (!Array.isArray(points) || points.length < 1 || points.length > 6 ||
      !validPoints(points)) {
    return invalidProposal()
  }
  if (points.some((point, index) => index > 0 && point.s <= points[index - 1].s)) return invalidProposal()
  const stations = roundArm([[0, 0], ...points.map(({ s, h }) => [s, h]), [320, 0]])
  if (!stations || stations.some(([, h]) => Math.abs(h) > blank)) return unformableArm()
  return { stations, reason: null }
}

function validFit(metrics) {
  return Array.isArray(metrics?.studs) && metrics.studs.length === 2 &&
    metrics.studs.every(({ lower, upper, closest }) => finite(lower) && finite(upper) &&
      finite(closest?.angle) && finite(closest?.lower) && finite(closest?.upper) &&
      Array.isArray(closest?.point) && closest.point.length === 2 && closest.point.every(finite))
}

function hasLegLifts(poses) {
  const expected = [0, 15, 30, 15, 0]
  const matches = poses.filter(({ angle }) => expected.includes(angle))
  return matches.length === expected.length && expected.every((angle, index) =>
    matches[index].angle === angle && finite(matches[index].lift))
}

function validCentreline(metrics) {
  return Array.isArray(metrics?.tube?.centreline) && metrics.tube.centreline.length > 0 &&
    metrics.tube.centreline.every((station) => Array.isArray(station) && station.length === 3 && station.every(finite))
}

function validPoseLifts(metrics) {
  return Array.isArray(metrics?.poses) && hasLegLifts(metrics.poses)
}

function storedTriangles(metrics, required) {
  if (Number.isSafeInteger(metrics?.storedTriangles) && metrics.storedTriangles >= 0) {
    return [metrics.storedTriangles]
  }
  if (required) throw new TypeError('missing stored triangle measure')
  return []
}

function fitSummary(role, measurement) {
  const { metrics } = measurement
  if (measurement.passed !== (measurement.reason === 'clear')) {
    throw new TypeError('inconsistent fit outcome')
  }
  const required = measurement.passed || measurement.reason === 'violation'
  if (!validFit(metrics)) {
    if (required) throw new TypeError('missing fit measures')
    return { role, reason: measurement.reason, passed: measurement.passed, mounts: [], minimum_lower_mm: [],
      lifts_mm: [], min_h_mm: [], max_h_mm: [], blank_mm: [blank],
      stored_triangles: storedTriangles(metrics, false) }
  }
  const mounts = metrics.studs.map(({ lower, upper, closest }) => ({
    angle_deg: closest.angle, lower_mm: lower, upper_mm: upper,
    s_mm: closest.point[0], h_mm: closest.point[1],
  }))
  return { role, reason: measurement.reason, passed: measurement.passed, mounts,
    minimum_lower_mm: [Math.min(...metrics.studs.map(({ lower }) => lower))],
    lifts_mm: [], min_h_mm: [], max_h_mm: [], blank_mm: [blank],
    stored_triangles: storedTriangles(metrics, required) }
}

function targetLifts(poses) {
  const first = (angle) => poses.find((pose) => pose.angle === angle)?.lift
  const last = (angle) => poses.findLast((pose) => pose.angle === angle)?.lift
  return [first(0), first(15), first(30), last(30), last(15), last(0)]
}

function motionSummary(role, measurement) {
  const { metrics } = measurement
  const required = measurement.passed
  const centrelineAvailable = validCentreline(metrics)
  const posesAvailable = validPoseLifts(metrics)
  if (required && (!centrelineAvailable || !posesAvailable)) throw new TypeError('missing motion measures')
  const heights = centrelineAvailable ? metrics.tube.centreline.map(([, h]) => h) : []
  const lifts = posesAvailable ? targetLifts(metrics.poses) : []
  if (lifts.some((lift) => !finite(lift))) throw new TypeError('missing motion lift measure')
  return { role, reason: measurement.reason, passed: measurement.passed, mounts: [], minimum_lower_mm: [],
    lifts_mm: lifts, min_h_mm: heights.length ? [Math.min(...heights)] : [],
    max_h_mm: heights.length ? [Math.max(...heights)] : [], blank_mm: [blank],
    stored_triangles: storedTriangles(metrics, required) }
}

export function summarize(role, measurement) {
  if (!['east', 'west', 'motion'].includes(role)) throw new TypeError('unknown role')
  if (!measurement || typeof measurement.reason !== 'string' || typeof measurement.passed !== 'boolean') {
    throw new TypeError('invalid measurement')
  }
  return role === 'motion' ? motionSummary(role, measurement) : fitSummary(role, measurement)
}
