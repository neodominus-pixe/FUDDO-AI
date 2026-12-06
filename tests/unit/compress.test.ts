import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Document, NodeIO } from '@gltf-transform/core'
import { compressGlb } from '../../lib/chef/compress'

// A flat 60 x 60 grid of triangles: plain float data that Draco should shrink a lot.
function grid(): Uint8Array {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const n = 60
  const pos = new Float32Array(n * n * 3)
  for (let i = 0; i < n * n; i++) pos.set([i % n, Math.sin(i) * 0.1, Math.floor(i / n)], i * 3)
  const idx: number[] = []
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) idx.push(y * n + x, y * n + x + 1, (y + 1) * n + x, y * n + x + 1, (y + 1) * n + x + 1, (y + 1) * n + x)
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(pos).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buffer))
  const mesh = doc.createMesh().addPrimitive(prim)
  doc.createScene().addChild(doc.createNode().setMesh(mesh))
  return new NodeIO().writeBinary(doc) as unknown as Uint8Array
}

describe('dish model compression', () => {
  it('makes a plain model smaller and still a valid GLB', async () => {
    const raw = await grid()
    const out = await compressGlb(raw)
    assert.ok(out.byteLength < raw.byteLength / 2, `${raw.byteLength} -> ${out.byteLength}`)
    assert.equal(Buffer.from(out).subarray(0, 4).toString(), 'glTF')
  })

  it('never returns a bigger file than it was given', async () => {
    const once = await compressGlb(await grid())
    assert.ok((await compressGlb(once)).byteLength <= once.byteLength)
  })
})
