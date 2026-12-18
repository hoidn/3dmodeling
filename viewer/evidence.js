import { decode } from './structure.js'

const columns = [['environment', 'Visible mesh'], ['collision', 'Collision mesh']]
const number = new Intl.NumberFormat('en')
const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 })
const label = (text) => text[0].toUpperCase() + text.slice(1)
const meters = (value) => value == null ? 'Missing' : value.toFixed(2) + ' m'
const result = (route) => route.observedPass == null ? 'Unknown' : route.observedPass ? 'Clear' : 'Blocked'
const pass = (passed) => passed ? 'Pass' : '<span class="failure">Fail</span>'

function table(caption, headings, rows) {
  return '<h3>' + caption + '</h3><table aria-label="' + caption + '"><thead><tr>' +
    headings.map((heading) => '<th scope="col">' + heading + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(([name, ...cells]) => '<tr><th scope="row">' + name + '</th>' +
    cells.map((cell) => '<td>' + cell + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
}

function routes(exports) {
  const rows = columns.flatMap(([kind, name]) => exports[kind].routes.map((route) => [
    name, label(route.probe) + ' · ' + label(route.direction), route.expectedPass ? 'Clear' : 'Blocked',
    result(route), pass(route.passed),
  ]))
  return table('Independent capsule sweeps', ['Export', 'Route', 'Expected', 'Measured', 'Check'], rows)
}

function dimensions(exports) {
  const headings = ['Export', 'Witness', 'Expected', 'Measured', 'Check']
  const rows = columns.flatMap(([kind, name]) => {
    const { jambs, span } = exports[kind].dimensions
    return [...jambs, span].map((dimension, i) => [name, ['Left jamb X', 'Right jamb X', 'Return span'][i],
      meters(dimension.expectedMeters), meters(dimension.measuredMeters), pass(dimension.passed)])
  })
  return table('Dimensions', headings, rows)
}

function downloadLink(section, text, filename, content, type) {
  const link = document.createElement('a')
  link.textContent = text
  link.href = '#evidence'
  link.download = filename
  link.addEventListener('click', (event) => {
    event.preventDefault()
    const url = URL.createObjectURL(new Blob([content()], { type }))
    const download = document.createElement('a')
    download.href = url
    download.download = filename
    download.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  })
  section.append(link)
}

export function showEvidence(body, entry, assets) {
  const { report } = entry
  const { reduction } = report
  const { dense, environment, collision } = report.exports
  const labels = [['Dense input', dense], ['Visible mesh', environment], ['Collision mesh', collision]]
  const measured = reduction.fraction === null ? 'unavailable' : percent.format(reduction.fraction)
  const heading = '<h3>Stored structural triangles</h3><p><strong>' +
    number.format(dense.triangles) + ' → ' + number.format(environment.triangles) +
    '</strong> from dense input to visible export. Reduction ' + measured + ' · ' +
    percent.format(reduction.minimum) + ' minimum · ' + pass(reduction.passed) +
    '. Counts exclude the conservatory dressing.</p>'
  const counts = table('Triangle counts', ['Asset', 'Total', 'Wall only', 'GLB validation'],
    labels.map(([name, asset]) => [name, number.format(asset.triangles), number.format(asset.wallTriangles),
      pass(asset.validation.passed)]))
  body.innerHTML = heading + '<div class="evidence-grid"><div>' + counts + '</div><div>' +
    routes(report.exports) + '</div><div>' + dimensions(report.exports) + '<p>All three dimensions use a ' +
    meters(environment.dimensions.toleranceMeters) + ' tolerance.</p></div><div>' +
    '<h3>Downloads</h3><div class="downloads"></div><p>Reference silhouette and hardware frame-time measurements are pending.</p></div></div>'
  const downloads = body.querySelector('.downloads')
  downloadLink(downloads, 'Build report (JSON)', 'build-report.json', () => JSON.stringify(report, null, 2),
    'application/json')
  for (const [kind, title] of [['dense', 'Dense input'], ...columns]) {
    downloadLink(downloads, title + ' (GLB)', report.exports[kind].file, () => decode(assets[entry.assets[kind]]),
      'model/gltf-binary')
  }
}
