import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Scene } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'

// GLTFExporter reads blobs through the browser FileReader API.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
}

export async function writeGlb(file, mesh) {
  const scene = new Scene()
  const material = new MeshStandardMaterial({ color: 0xc8ac8d, roughness: 0.9 })
  for (const patch of mesh) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(patch.positions, 3))
    geometry.setIndex(new BufferAttribute(patch.indices, 1))
    geometry.computeVertexNormals()
    const node = new Mesh(geometry, material)
    node.name = patch.name
    scene.add(node)
  }
  const bytes = await new GLTFExporter().parseAsync(scene, { binary: true })
  await writeFile(file, new Uint8Array(bytes))
}

export async function writeMeshes(directory, { dense, environment, collision }) {
  await mkdir(directory, { recursive: true })
  await Promise.all([
    writeGlb(join(directory, 'dense.glb'), dense),
    writeGlb(join(directory, 'environment.glb'), environment),
    writeGlb(join(directory, 'collision.glb'), collision),
  ])
}
