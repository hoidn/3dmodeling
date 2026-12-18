import { Box3, Vector3 } from 'three'

// Millimetres. This covers float32 roundoff at the vent's scale.
export const meshTolerance = 0.0001
const axes = ['x', 'y', 'z']

export function overlaps(a, b, tolerance = meshTolerance) {
  return axes.every((axis) => a.min[axis] <= b.max[axis] + tolerance && b.min[axis] <= a.max[axis] + tolerance)
}

export function meshPoints(mesh, world = false) {
  const { position } = mesh.geometry.attributes
  return Array.from({ length: position.count }, (_, index) => {
    const vertex = new Vector3().fromBufferAttribute(position, index)
    if (world) vertex.applyMatrix4(mesh.matrixWorld)
    return vertex.multiplyScalar(1000)
  })
}

export function meshTriangles(points, index) {
  const faces = []
  for (let i = 0; i < index.length; i += 3) {
    const vertices = [index[i], index[i + 1], index[i + 2]]
    const pointsOnFace = vertices.map((vertex) => points[vertex])
    faces.push({ id: i / 3, vertices, points: pointsOnFace, bounds: new Box3().setFromPoints(pointsOnFace) })
  }
  return faces
}

export function triangleTree(faces) {
  const bounds = new Box3()
  for (const face of faces) bounds.union(face.bounds)
  if (faces.length <= 8) return { bounds, faces }
  const size = bounds.getSize(new Vector3())
  const axis = axes.reduce((longest, current) => size[current] > size[longest] ? current : longest)
  faces.sort((a, b) => a.bounds.min[axis] + a.bounds.max[axis] - b.bounds.min[axis] - b.bounds.max[axis])
  const mid = Math.floor(faces.length / 2)
  return { bounds, children: [triangleTree(faces.slice(0, mid)), triangleTree(faces.slice(mid))] }
}

export function someFace(tree, face, predicate) {
  if (!overlaps(tree.bounds, face.bounds)) return false
  if (tree.faces) return tree.faces.some((other) => overlaps(face.bounds, other.bounds) && predicate(face, other))
  return tree.children.some((child) => someFace(child, face, predicate))
}

function edges(points) {
  return points.map((point, i) => points[(i + 1) % 3].clone().sub(point))
}

function separated(axis, a, b) {
  const length = axis.length()
  if (length < 1e-12) return false
  const first = a.map((point) => axis.dot(point))
  const second = b.map((point) => axis.dot(point))
  const tolerance = meshTolerance * length
  return Math.min(...first) > Math.max(...second) + tolerance ||
    Math.min(...second) > Math.max(...first) + tolerance
}

export function intersects(a, b) {
  const ea = edges(a.points)
  const eb = edges(b.points)
  const na = ea[0].clone().cross(ea[1])
  const nb = eb[0].clone().cross(eb[1])
  const axis = new Vector3()
  const separates = (direction) => separated(direction, a.points, b.points)
  if (separates(na) || separates(nb)) return false
  // In-plane axes also distinguish coplanar triangles.
  if (ea.some((edge) => separates(axis.crossVectors(na, edge))) ||
      eb.some((edge) => separates(axis.crossVectors(nb, edge)))) return false
  return !ea.some((first) => eb.some((second) => separates(axis.crossVectors(first, second))))
}

function componentPoints(points, faces) {
  const parents = points.map((_, index) => index)
  function root(index) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]]
      index = parents[index]
    }
    return index
  }
  for (const { vertices: [a, b, c] } of faces) {
    parents[root(b)] = root(a)
    parents[root(c)] = root(a)
  }
  return points.filter((_, index) => parents[index] === index)
}

export function contains(point, mesh) {
  if (!mesh.bounds.containsPoint(point)) return false
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const cross = new Vector3()
  let angle = 0
  for (const { points } of mesh.faces) {
    a.subVectors(points[0], point)
    b.subVectors(points[1], point)
    c.subVectors(points[2], point)
    const al = a.length(), bl = b.length(), cl = c.length()
    angle += 2 * Math.atan2(a.dot(cross.crossVectors(b, c)),
      al * bl * cl + al * b.dot(c) + bl * a.dot(c) + cl * a.dot(b))
  }
  return Math.abs(angle) > 2 * Math.PI
}

export function collisionMesh(mesh, points = meshPoints(mesh, true)) {
  const faces = meshTriangles(points, mesh.geometry.index.array)
  return { faces, bounds: new Box3().setFromPoints(points), tree: triangleTree(faces.slice()),
    components: componentPoints(points, faces) }
}

export function collision(a, b, allowed) {
  let contact = false
  for (const face of a.faces) {
    const forbidden = someFace(b.tree, face, (first, second) => {
      if (!intersects(first, second)) return false
      const region = first.bounds.clone().intersect(second.bounds)
      if (!allowed(region)) return true
      contact = true
      return false
    })
    if (forbidden) return 'interference'
  }
  if (a.components.some((p) => contains(p, b) && !allowed(new Box3(p, p))) ||
      b.components.some((p) => contains(p, a) && !allowed(new Box3(p, p)))) return 'containment'
  return contact ? 'allowed' : null
}
