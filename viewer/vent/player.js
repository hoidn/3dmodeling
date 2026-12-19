import { AnimationMixer, LoopOnce, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
const loader = new GLTFLoader()
const radians = Math.PI / 180

export async function loadPlayer(bytes) {
  const { scene, animations: [clip] } = await loader.parseAsync(bytes.buffer, '')
  scene.updateMatrixWorld(true)
  const mixer = new AnimationMixer(scene)
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  const rail = scene.getObjectByName('Rail')
  const arm = scene.getObjectByName('Arm')
  rail.geometry.computeBoundingBox()
  arm.geometry.computeBoundingBox()
  return {
    scene, mixer, action, rail,
    railCentre: rail.geometry.boundingBox.getCenter(new Vector3()),
    shaft: scene.getObjectByName('Shaft'),
    armBounds: arm.geometry.boundingBox,
    end: project(scene, ['Hub', 'Arm', 'Grip']),
    moving: project(scene, ['Sash', 'Glass', 'Rail']),
    fixed: project(scene, ['Frame', 'BearingR']),
  }
}

function project(scene, parts) {
  return parts.map((name) => {
    const mesh = scene.getObjectByName(name)
    const { geometry, matrixWorld } = mesh
    const { position } = geometry.attributes
    const vertices = Array.from({ length: position.count }, (_, i) => {
      const point = new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrixWorld)
      return [-point.z * 1000, -point.y * 1000]
    })
    const { array } = geometry.index
    const path = new Path2D()
    for (let i = 0; i < array.length; i += 3) {
      const [a, b, c] = [array[i], array[i + 1], array[i + 2]].map((index) => vertices[index])
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      path.moveTo(...a)
      path.lineTo(...(area < 0 ? c : b))
      path.lineTo(...(area < 0 ? b : c))
      path.closePath()
    }
    return path
  })
}

export function pose(player, angle, leg) {
  const time = leg === 'opening' ? angle / 30 : 2 - angle / 30
  player.action.paused = false
  player.action.enabled = true
  player.mixer.setTime(time)
  player.scene.updateMatrixWorld(true)
}

export function prepareCanvas(element, ctx) {
  const { width, height } = element.getBoundingClientRect()
  const dpr = window.devicePixelRatio
  if (element.width !== Math.round(width * dpr)) element.width = Math.round(width * dpr)
  if (element.height !== Math.round(height * dpr)) element.height = Math.round(height * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.font = '12px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  return { ctx, width, height }
}

export function line(ctx, startX, startY, endX, endY, color, dash = []) {
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.setLineDash(dash)
  ctx.beginPath()
  ctx.moveTo(startX, startY)
  ctx.lineTo(endX, endY)
  ctx.stroke()
  ctx.setLineDash([])
}

export function text(ctx, value, x, y, color = '#304b3e', align = 'left') {
  ctx.textAlign = align
  ctx.fillStyle = color
  ctx.fillText(value, x, y)
}

export function disc(ctx, x, y, radius, fill, edge) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, 2 * Math.PI)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = edge
  ctx.stroke()
}

export function fillParts(ctx, parts, colors) {
  parts.forEach((path, i) => {
    ctx.fillStyle = colors[i]
    ctx.fill(path)
  })
}

export function stockOutline(ctx, bounds, scale) {
  const { min, max } = bounds
  ctx.strokeStyle = '#987642'
  ctx.setLineDash([3 / scale, 2 / scale])
  ctx.lineWidth = 1 / scale
  ctx.strokeRect(-max.z * 1000, -max.y * 1000, (max.z - min.z) * 1000, (max.y - min.y) * 1000)
  ctx.setLineDash([])
}

export function rotation(player) {
  const { x, w } = player.shaft.quaternion
  return 2 * Math.atan2(x, w)
}

export function railPosition(model) {
  return model.railCentre.clone().applyMatrix4(model.rail.matrixWorld)
}

export function drawElevation({ ctx, width, height }, model, lift) {
  if (width <= 54 || height <= 59) return
  const scale = Math.min((width - 54) / 920, (height - 36) / 565)
  const originX = (width - 800 * scale) / 2
  const originY = (height - 565 * scale) / 2 + 430 * scale - 3
  for (let x = 0; x <= 800; x += 100) {
    line(ctx, originX + x * scale, 18, originX + x * scale, originY + 18, '#bacbbb', [2, 5])
  }
  line(ctx, 16, originY, width - 16, originY, '#799385', [4, 4])
  ctx.save()
  ctx.translate(originX, originY)
  ctx.scale(scale, scale)
  fillParts(ctx, model.fixed, ['#456252', '#9e723c'])
  ctx.rotate(-rotation(model))
  fillParts(ctx, model.moving, ['#335b48', '#9bbfb0', '#294b3e'])
  ctx.restore()
  const rail = railPosition(model)
  const railX = originX - rail.z * 1000 * scale
  const railY = originY - lift * scale
  line(ctx, railX, railY, railX, originY, '#8f6938', [4, 3])
  disc(ctx, railX, railY, 3, '#f9e5b1', '#6f542f')
  disc(ctx, originX, originY, 4, '#e9d5a8', '#7d6036')
  line(ctx, originX - 8, originY - 8, originX - 23, originY - 34, '#5d7467')
  text(ctx, 'Hinge', originX - 23, originY - 44, '#304b3e', 'center')
  if (railY > 54) {
    line(ctx, railX, railY - 10, railX, railY - 30, '#5d7467')
    text(ctx, 'Lower rail', Math.min(width - 17, railX + 24), railY - 39, '#304b3e', 'right')
  } else {
    line(ctx, railX + 12, railY + 6, railX + 18, railY + 15, '#5d7467')
    text(ctx, 'Lower rail', railX + 18, railY + 23)
  }
  line(ctx, 19, height - 14, 19 + 200 * scale, height - 14, '#5d7467')
  text(ctx, '200 mm', 23 + 200 * scale, height - 14, '#4c6055')
  text(ctx, 'Closed roof plane', width - 18, height - 14, '#4c6055', 'right')
}

export function polar(stud) {
  return [stud.radius * Math.cos(stud.angle * radians), stud.radius * Math.sin(stud.angle * radians)]
}

export function drawStud(ctx, x, y, radius, index, hit, labelY) {
  const color = hit ? '#a53526' : '#8a6839'
  disc(ctx, x, y, radius, hit ? '#f2c9b7' : '#dac59b', color)
  ctx.save()
  ctx.clip()
  for (let delta = -2 * radius; delta < 2 * radius; delta += 4) {
    line(ctx, x - radius, y + delta, x + radius, y + delta - 2 * radius, color)
  }
  ctx.restore()
  if (!hit) {
    const side = Math.sign(labelY - y)
    line(ctx, x, y + radius * side, x, labelY - 8 * side, color)
    text(ctx, 'Stud ' + (index + 1), x, labelY, color, 'center')
  }
}

export function markContact(ctx, hit, x, y) {
  const [s, h] = hit.point
  const theta = hit.angle * radians
  const px = x(s * Math.cos(theta) - h * Math.sin(theta))
  const py = y(h * Math.cos(theta) + s * Math.sin(theta))
  disc(ctx, px, py, 8, '#fff1e0aa', '#a53526')
  line(ctx, px - 11, py, px + 11, py, '#a53526')
  line(ctx, px, py - 11, px, py + 11, '#a53526')
  const labelY = py - 22
  line(ctx, px, py - 9, px, labelY + 8, '#a53526')
  text(ctx, 'Stud ' + (hit.stud + 1) + ' contact', px, labelY, '#a53526', 'center')
}

function plotSamples(ctx, samples, x, y, index) {
  ctx.beginPath()
  for (const [i, { angle: poseAngle, gap }] of samples.entries()) {
    if (i === 0) ctx.moveTo(x(poseAngle), y(gap))
    else ctx.lineTo(x(poseAngle), y(gap))
  }
  ctx.strokeStyle = index === 0 ? '#315e4b' : '#936b35'
  ctx.lineWidth = 1.8
  ctx.setLineDash(index === 0 ? [] : [4, 3])
  ctx.stroke()
  ctx.setLineDash([])
}

function shadeUncertainty(ctx, x, top, bottom, interval) {
  if (!interval) return
  const left = x(interval.from)
  const width = Math.max(x(interval.to) - left, 2)
  ctx.fillStyle = '#dbc39c'
  ctx.fillRect(left, top, width, bottom - top)
}

export function drawPlot({ ctx, width, height }, fit, [min, max], angle) {
  const margin = 60, top = 10, bottom = height - 27
  const x = (degrees) => margin + (width - margin - 20) * degrees / 30
  const y = (gap) => bottom - (gap - min) / (max - min) * (bottom - top)
  shadeUncertainty(ctx, x, top, bottom, fit.earlierUncertain)
  line(ctx, margin, bottom, width - 20, bottom, '#97a69a')
  line(ctx, margin, y(0), width - 20, y(0), '#a53526')
  line(ctx, margin, y(3), width - 20, y(3), '#987642', [5, 3])
  text(ctx, '0 mm', margin - 7, y(0) + 6, '#a53526', 'right')
  text(ctx, '3 mm', margin - 7, y(3) - 6, '#7e5927', 'right')
  for (const degrees of [0, 15, 30]) text(ctx, degrees + '°', x(degrees), bottom + 15, '#304b3e', 'center')
  fit.studs?.forEach(({ samples }, index) => plotSamples(ctx, samples, x, y, index))
  line(ctx, x(angle), top, x(angle), bottom, '#1a3027', [3, 3])
}

export function nearestGap(stud, angle) {
  return (stud?.samples ?? []).reduce((best, sample) =>
    !best || Math.abs(sample.angle - angle) < Math.abs(best.angle - angle) ? sample : best, null)
}

export async function verifyBytes(bytes, digest) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const actual = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (actual !== digest) throw new Error('Digest mismatch')
}
