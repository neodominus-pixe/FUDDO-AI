import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SAMPLE_MODEL, sampleFor } from './samples'

// Tripo image-to-3D, checked against Tripo's docs on 2026-12-06 (developers.tripo3d.ai, API v3):
//   POST /v3/generation/image-to-model  { input: <image URL>, model, ... }  ->  { code: 0, data: { task_id } }
//   GET  /v3/tasks/{task_id}  ->  status queued | running | success | failed | cancelled, progress 0-100,
//                                 output.model_url (GLB, a short-lived link), cost_amount (USD)
// Tripo deletes outputs after 7 days, so the model is downloaded and stored the moment it is ready.
// Without TRIPO_API_KEY (tests, local work) a free stand-in "builds" the landing page's pizza model instantly.

const BASE = 'https://openapi.tripo3d.ai/v3'

export const usingTripo = () => (process.env.TRIPO_PROVIDER ?? (process.env.TRIPO_API_KEY ? 'tripo' : 'mock')) === 'tripo'
const MOCK_PREFIX = 'mock-'

export type TaskState =
  | { status: 'running'; progress: number }
  | { status: 'success'; modelUrl: string; costUsd: number | null }
  | { status: 'failed'; error: string }

export class TripoError extends Error {}

/** Starts building a 3D model of the image at `imageUrl` (a link Tripo can download). Returns the task id. */
/** `hint` is what the dish is (its title): the free stand-in uses it to pick a sample model. */
export async function startModel(imageUrl: string, hint = ''): Promise<string> {
  if (!usingTripo()) return `${MOCK_PREFIX}${sampleFor(hint)}-${crypto.randomUUID()}`
  const body = await tripo('/generation/image-to-model', {
    method: 'POST',
    body: JSON.stringify({
      input: imageUrl,
      model: process.env.TRIPO_MODEL || 'v3.5-20261108',
      texture: true,
      pbr: true,
      texture_quality: 'standard',
      texture_alignment: 'original_image',
      // A dish on the web: enough detail to read the food, light enough to open on a phone.
      face_limit: 50_000,
    }),
  })
  const id = (body as { data?: { task_id?: string } }).data?.task_id
  if (!id) throw new TripoError('Tripo did not return a task.')
  return id
}

export async function checkModel(taskId: string): Promise<TaskState> {
  if (taskId.startsWith(MOCK_PREFIX)) return { status: 'success', modelUrl: `mock:${taskId.startsWith(`${MOCK_PREFIX}burger-`) ? 'burger' : 'classic'}`, costUsd: 0 }
  return readTask(await tripo(`/tasks/${encodeURIComponent(taskId)}`, { method: 'GET' }))
}

/** What a task query says, in the three states the studio cares about. */
export function readTask(body: unknown): TaskState {
  const d = (body as { data?: Record<string, unknown> }).data ?? {}
  const status = String(d.status ?? '')
  if (status === 'success') {
    const url = (d.output as { model_url?: string } | undefined)?.model_url
    if (!url) return { status: 'failed', error: d.files_expired ? 'Tripo no longer has this model (kept 7 days).' : 'Tripo finished without a model.' }
    const cost = Number(d.cost_amount)
    return { status: 'success', modelUrl: url, costUsd: Number.isFinite(cost) ? cost : null }
  }
  if (['failed', 'cancelled', 'banned', 'expired'].includes(status)) {
    return { status: 'failed', error: String(d.error_message || (status === 'cancelled' ? 'The 3D build was cancelled.' : 'The 3D service could not build this model.')) }
  }
  // queued, running, or a status Tripo has not documented yet: keep waiting.
  return { status: 'running', progress: Math.max(0, Math.min(100, Number(d.progress) || 0)) }
}

export async function downloadModel(modelUrl: string): Promise<Uint8Array> {
  if (modelUrl.startsWith('mock:')) return new Uint8Array(await readFile(join(process.cwd(), SAMPLE_MODEL[modelUrl === 'mock:burger' ? 'burger' : 'classic'])))
  const res = await fetch(modelUrl, { signal: AbortSignal.timeout(90_000) })
  if (!res.ok) throw new TripoError(`Could not download the model from Tripo (${res.status}).`)
  return new Uint8Array(await res.arrayBuffer())
}

async function tripo(path: string, init: RequestInit): Promise<unknown> {
  const key = process.env.TRIPO_API_KEY
  if (!key) throw new TripoError('TRIPO_API_KEY is not set. Add it to .env.local and restart the server.')
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30_000),
  })
  const body = (await res.json().catch(() => null)) as { code?: number; message?: string; suggestion?: string } | null
  if (!res.ok || (body && body.code !== 0)) {
    // Balance, rate limits and bad images are all actionable, so Tripo's own words are passed on.
    throw new TripoError([body?.message ?? `Tripo request failed (${res.status}).`, body?.suggestion].filter(Boolean).join(' '))
  }
  return body
}
