import 'server-only'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, draco, prune, textureCompress, weld } from '@gltf-transform/functions'
import draco3d from 'draco3dgltf'
import sharp from 'sharp'

// Makes a dish model small enough to open quickly on a phone before it is stored: duplicate data merged, unused data
// dropped, geometry compressed with Draco (decoded in the browser from /draco, as the rest of the site already does),
// and textures turned into WebP no larger than 2048 pixels. A model that would not get smaller is kept as it came.

const MAX_TEXTURE = 2048

let io: Promise<NodeIO> | null = null
function reader() {
  io ??= (async () => {
    return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'draco3d.encoder': await draco3d.createEncoderModule(),
    })
  })()
  return io
}

export async function compressGlb(bytes: Uint8Array): Promise<Uint8Array> {
  const node = await reader()
  const doc = await node.readBinary(bytes)
  await doc.transform(dedup(), prune(), weld(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [MAX_TEXTURE, MAX_TEXTURE] }), draco())
  const out = await node.writeBinary(doc)
  return out.byteLength < bytes.byteLength ? out : bytes
}
