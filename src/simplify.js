export function gridIndices(columns, rows) {
  const indices = new Uint16Array((columns - 1) * (rows - 1) * 6)
  let offset = 0
  for (let row = 0; row < rows - 1; row++) {
    for (let column = 0; column < columns - 1; column++) {
      const a = row * columns + column
      const b = a + 1
      const c = a + columns
      const d = c + 1
      indices.set([a, b, c, b, d, c], offset)
      offset += 6
    }
  }
  return indices
}

function samples(count, stride) {
  const indices = []
  for (let index = 0; index < count - 1; index += stride) indices.push(index)
  indices.push(count - 1)
  return indices
}

export function simplify(mesh, stride) {
  if (!Number.isInteger(stride) || stride < 1) {
    throw new RangeError('Simplification stride must be a positive integer')
  }

  return mesh.map((patch) => {
    const columns = samples(patch.columns, stride)
    const rows = samples(patch.rows, stride)
    const positions = new Float32Array(columns.length * rows.length * 3)
    let offset = 0
    for (const row of rows) {
      for (const column of columns) {
        const source = (row * patch.columns + column) * 3
        positions.set(patch.positions.subarray(source, source + 3), offset)
        offset += 3
      }
    }
    return {
      name: patch.name,
      columns: columns.length,
      rows: rows.length,
      positions,
      indices: gridIndices(columns.length, rows.length),
    }
  })
}
