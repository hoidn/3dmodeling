const fields = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).length === expected.length
  && expected.every((key) => Object.hasOwn(value, key))

function integer(value, low, high) {
  return Number.isSafeInteger(value) && value >= low && value <= high
}

export function validateBrief(value) {
  if (!fields(value, ['studs', 'blank']) || !Array.isArray(value.studs) || value.studs.length !== 2
      || !integer(value.blank, 20, 60)) throw new TypeError('invalid vent brief')

  const studs = value.studs.map((stud) => {
    if (!fields(stud, ['radius', 'angle']) || !integer(stud.radius, 90, 250)
        || !integer(stud.angle, -20, 45)) throw new TypeError('invalid vent stud')
    return { radius: stud.radius, angle: stud.angle }
  })
  const [a, b] = studs
  const angle = (a.angle - b.angle) * Math.PI / 180
  const distance = Math.hypot(a.radius - b.radius, 2 * Math.sqrt(a.radius * b.radius) * Math.sin(angle / 2))
  if (distance < 20 - 1e-9) throw new RangeError('vent studs overlap')

  return { studs, blank: value.blank }
}
