import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Scene } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
}

export function makeWallScene({
  obstruction = false,
  removeAdjacent = false,
  wallOffset = 0,
  wallThickness = 0.24,
  startObstruction = false,
  lintel = true,
  returnOutside = false,
} = {}) {
  const scene = new Scene()
  const parent = new Group()
  const nested = new Group()
  parent.position.set(0.2, 0.1, -0.15)
  nested.position.set(-0.1, -0.1, 0.05)
  parent.add(nested)
  scene.add(parent)

  const material = new MeshStandardMaterial()
  const box = (x, y, z, width, height, depth) => {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), material)
    mesh.position.set(x - 0.1, y, z + 0.1)
    nested.add(mesh)
    return mesh
  }

  box(-2.725, 1.1, 1 + wallOffset, 0.55, 2.2, wallThickness)
  if (!removeAdjacent) box(-0.775, 1.1, 1 + wallOffset, 1.55, 2.2, wallThickness)
  if (lintel) box(-2, 2.15, 1 + wallOffset, 0.9, 0.3, wallThickness)
  if (obstruction) box(-1.72, 1, 1, 0.01, 0.8, 0.015)
  if (startObstruction) box(-1, 1, -1.6, 0.02, 0.8, 0.02)
  if (returnOutside) box(0.25, 1.1, 1.5, 0.5, 2.2, 0.24)
  return scene
}

export async function writeWall(file, options) {
  await mkdir(dirname(file), { recursive: true })
  const bytes = await new GLTFExporter().parseAsync(makeWallScene(options), { binary: true })
  await writeFile(file, new Uint8Array(bytes))
}

export async function loadWall(file) {
  const bytes = new Uint8Array(await readFile(file))
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer, '')
  return scene
}

export function glbFile(document, binary, name = 'wall.glb') {
  const json = Buffer.from(typeof document === 'string' ? document : JSON.stringify(document))
  const jsonLength = Math.ceil(json.length / 4) * 4
  const binLength = Math.ceil(binary.length / 4) * 4
  const bytes = Buffer.alloc(28 + jsonLength + binLength)
  bytes.write('glTF')
  bytes.writeUInt32LE(2, 4)
  bytes.writeUInt32LE(bytes.length, 8)
  bytes.writeUInt32LE(jsonLength, 12)
  bytes.write('JSON', 16)
  bytes.fill(0x20, 20, 20 + jsonLength)
  json.copy(bytes, 20)
  bytes.writeUInt32LE(binLength, 20 + jsonLength)
  bytes.write('BIN\0', 24 + jsonLength)
  bytes.set(binary, 28 + jsonLength)
  return new File([bytes], name)
}
