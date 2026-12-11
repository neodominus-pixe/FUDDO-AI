import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { familyFor, type ShapeFamily } from '@/lib/shapes'

// Forms that have a hand-built model in public/models, swapped in for the procedural mesh once the plate is on
// screen. The procedural shape stays in the model the server builds, so a download, a snapshot taken before the
// file arrives and a missing file all still show a pizza.
//
// Each model is authored in metres, Y up, the lowest point at Y = 0 and centred on X and Z. `radius` and `crown`
// are what it is fitted by: the procedural forms are unit-sized, -1..1 across and -1..1 up, and that is the space the
// layout scales and seats toppings in. The crown is the crust's mean height around the ring, not its highest blister.
// `browning` turns the model's greyscale cooking colour (1 = raw, darker = more done) into what an oven actually does to
// dough: grey multiplied onto a beige dough reads as khaki and mud, where real crust goes gold, then brown, then char.
// The stops are chosen as they should look on screen and converted to linear, as `shade` does for the built shapes.
type Authored = { url: string; radius: number; crown: number; browning?: Array<[number, [number, number, number]]> }

const DOUGH_BROWNING: Authored['browning'] = [
  [0.55, [0.34, 0.21, 0.12]],
  [0.63, [0.58, 0.37, 0.2]],
  [0.72, [0.78, 0.55, 0.32]],
  [0.82, [0.9, 0.74, 0.52]],
  [0.92, [0.97, 0.91, 0.8]],
  [1, [1, 1, 1]],
]

const AUTHORED: Partial<Record<ShapeFamily, Authored>> = {
  // Built in Blender (docs/blender/pizza.blend): 30 cm across, crust 2.55 cm, deck 0.5 cm -- which puts the deck at
  // -0.61 in unit space, the level DECK_LEVEL.pizza seats the sauce and toppings at.
  pizza: { url: '/models/pizza.glb', radius: 0.15, crown: 0.0255, browning: DOUGH_BROWNING },
}

function browned(g: THREE.BufferGeometry, stops: NonNullable<Authored['browning']>) {
  const col = g.getAttribute('color')
  if (!col) return
  const out = new Float32Array(col.count * 3)
  for (let i = 0; i < col.count; i++) {
    const v = col.getX(i)
    let k = 1
    while (k < stops.length - 1 && stops[k][0] < v) k++
    const [v0, c0] = stops[k - 1]
    const [v1, c1] = stops[k]
    const f = Math.min(1, Math.max(0, (v - v0) / (v1 - v0)))
    for (let j = 0; j < 3; j++) out[i * 3 + j] = Math.pow(c0[j] + (c1[j] - c0[j]) * f, 2.2)
  }
  g.setAttribute('color', new THREE.BufferAttribute(out, 3))
}

const cache = new Map<ShapeFamily, Promise<THREE.BufferGeometry | null>>()

// The models are Draco-compressed. The decoder is served from public/draco, copied from
// node_modules/three/examples/jsm/libs/draco/gltf: copy it again whenever three is upgraded, since the two must match.
// One decoder for every model, made on first use so nothing is fetched until a plate needs it.
let draco: DRACOLoader | null = null
function loader() {
  draco ??= new DRACOLoader().setDecoderPath('/draco/')
  return new GLTFLoader().setDRACOLoader(draco)
}

function geometryFor(form: ShapeFamily): Promise<THREE.BufferGeometry | null> {
  const hit = cache.get(form)
  if (hit) return hit
  const a = AUTHORED[form]
  if (!a) return Promise.resolve(null)
  const job = loader()
    .loadAsync(a.url)
    .then((gltf) => {
      let found: THREE.BufferGeometry | null = null
      gltf.scene.traverse((o) => {
        if (!found && (o as THREE.Mesh).isMesh) found = (o as THREE.Mesh).geometry
      })
      if (!found) return null
      const g = found as THREE.BufferGeometry
      // Into unit space: the rim at 1, the bottom at -1 and the crust at 1. applyMatrix4 carries the normals through
      // the non-uniform scale correctly.
      const s = 1 / a.radius
      const sy = 2 / a.crown
      g.applyMatrix4(new THREE.Matrix4().makeScale(s, sy, s).premultiply(new THREE.Matrix4().makeTranslation(0, -1, 0)))
      if (a.browning) browned(g, a.browning)
      g.computeBoundingBox()
      g.computeBoundingSphere()
      return g
    })
    // A file that is missing or broken leaves the procedural shape in place; it is not worth breaking the plate over.
    .catch(() => null)
  cache.set(form, job)
  return job
}

// What a mesh is: the builder writes its form into the node's extras. Models saved before it did fall back to the
// name, which the loader has turned spaces into underscores in.
function formOf(o: THREE.Object3D): ShapeFamily | null {
  const d = o.userData ?? {}
  if (typeof d.form === 'string') return d.form as ShapeFamily
  if (typeof d.key !== 'string' || typeof d.role !== 'string' || d.key === 'sauce') return null
  return familyFor(o.name.replace(/_/g, ' '), d.role)
}

/** Puts the hand-built models in place of the procedural meshes they stand for. Resolves once every swap is done. */
export async function swapAuthored(root: THREE.Object3D): Promise<void> {
  const wanted: Array<{ mesh: THREE.Mesh; form: ShapeFamily }> = []
  root.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const form = formOf(m)
    if (form && AUTHORED[form]) wanted.push({ mesh: m, form })
  })
  await Promise.all(
    wanted.map(async ({ mesh, form }) => {
      const g = await geometryFor(form)
      if (!g) return
      mesh.geometry.dispose()
      mesh.geometry = g.clone()
      // The browning is in the vertex colours, multiplied into the piece's own colour.
      for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        ;(mat as THREE.MeshStandardMaterial).vertexColors = true
        mat.needsUpdate = true
      }
    }),
  )
}
