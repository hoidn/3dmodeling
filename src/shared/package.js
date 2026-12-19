import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { packageRecording } from '../vent/package.js'
import { verifyShared } from './verify.js'

export async function packageShared(root, output) {
  const verified = await verifyShared(root)
  const viewer = (path) => new URL('../../viewer/shared/' + path, import.meta.url)
  await packageRecording(verified, output, viewer, 'shared-data', 'shared-licenses', '.shared-player-')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) {
    console.error('Usage: node src/shared/package.js ROOT')
    process.exitCode = 1
  } else {
    const root = resolve(process.argv[2])
    const output = resolve(root, 'index.html')
    try {
      await packageShared(root, output)
      console.log(output)
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  }
}
