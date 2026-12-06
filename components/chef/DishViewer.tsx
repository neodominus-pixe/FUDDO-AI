'use client'

import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { DEFAULT_TRANSFORM, type Transform } from '@/lib/chef/types'

// The chef studio's 3D view of one dish model (a Tripo GLB, Draco-compressed by the server). Every model is centred,
// stood on the table and scaled to the same size, whatever size it arrived in; the chef's whole-dish edits are applied
// on top: size, a turn around the vertical axis, and a colour shift. Everything the model used is freed on unmount.

let draco: DRACOLoader | null = null

export default function DishViewer({ url, transform }: { url: string; transform: Transform }) {
  const box = useRef<HTMLDivElement>(null)
  const dish = useRef<THREE.Group | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const t = { ...DEFAULT_TRANSFORM, ...transform }

  useEffect(() => {
    const host = box.current
    if (!host) return
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    host.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = environment
    const sun = new THREE.DirectionalLight(0xffffff, 1.6)
    sun.position.set(2, 4, 3)
    scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x444444, 0.6))

    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100)
    camera.position.set(0, 1.25, 2.1)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.target.set(0, 0.2, 0)
    controls.minDistance = 0.8
    controls.maxDistance = 5
    controls.maxPolarAngle = Math.PI * 0.49 // never under the table

    const holder = new THREE.Group()
    scene.add(holder)
    dish.current = holder

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = host
      renderer.setSize(w, h, false)
      camera.aspect = w / Math.max(1, h)
      camera.updateProjectionMatrix()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    renderer.setAnimationLoop(() => {
      controls.update()
      renderer.render(scene, camera)
    })

    let cancelled = false
    draco ??= new DRACOLoader().setDecoderPath('/draco/')
    new GLTFLoader().setDRACOLoader(draco).load(
      url,
      (gltf) => {
        if (cancelled) return free(gltf.scene)
        fit(gltf.scene)
        holder.add(gltf.scene)
        setState('ready')
      },
      undefined,
      () => !cancelled && setState('failed'),
    )

    return () => {
      cancelled = true
      observer.disconnect()
      renderer.setAnimationLoop(null)
      controls.dispose()
      free(holder)
      environment.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      dish.current = null
    }
  }, [url])

  // The edits change only the holder, so moving a slider never reloads the model.
  useEffect(() => {
    const holder = dish.current
    if (!holder) return
    holder.scale.setScalar(t.scale)
    holder.rotation.y = THREE.MathUtils.degToRad(t.rotation)
  }, [t.scale, t.rotation])

  return (
    <div className="absolute inset-0">
      {/* The colour shift is a hue rotation of what is drawn; the neutral background and plate barely change. */}
      <div ref={box} className="h-full w-full [&>canvas]:block [&>canvas]:h-full [&>canvas]:w-full" style={{ filter: t.hue ? `hue-rotate(${t.hue}deg)` : undefined }} />
      {state === 'loading' ? (
        // A plate-shaped placeholder, the size of what is coming, until the model has loaded.
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-4">
          <div className="h-28 w-64 max-w-[70%] rounded-[50%] bg-ink/10 motion-safe:animate-pulse" aria-hidden="true" />
          <p className="text-sm text-muted">Loading the 3D model…</p>
        </div>
      ) : state === 'failed' ? (
        <p role="alert" className="absolute inset-0 m-auto h-fit text-center text-sm text-danger">
          The 3D model could not be loaded. Refresh to try again.
        </p>
      ) : null}
    </div>
  )
}

/** Centres the model on the table and scales it so its widest side is one unit. */
export function fit(model: THREE.Object3D) {
  const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3())
  const scale = 1 / Math.max(size.x, size.y, size.z, 1e-6)
  model.scale.multiplyScalar(scale)
  const box = new THREE.Box3().setFromObject(model)
  const centre = box.getCenter(new THREE.Vector3())
  model.position.sub(new THREE.Vector3(centre.x, box.min.y, centre.z))
}

/** Frees every geometry, material and texture under `root`; the GPU keeps them otherwise. */
function free(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    mesh.geometry?.dispose()
    for (const material of ([] as THREE.Material[]).concat(mesh.material ?? [])) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose()
      material.dispose()
    }
  })
}
