import type { SupabaseClient } from '@supabase/supabase-js'
import { releaseCredits, settleCredits } from '../credits'
import { compressGlb } from './compress'
import { checkModel, downloadModel, startModel, TripoError, usingTripo } from './tripo'

// Turning an approved dish image into a stored 3D model. Every write is the server's (service key) and is
// conditional on the version's current status, so a double click or two polls at once cannot start a second
// paid task or overwrite a finished model. The credits held for a build are kept on the version (build_hold_id):
// settled when the model is stored, released when the build fails.

export type VersionRow = { id: string; dish_id: string; number: number; status: string; image_path: string | null; tripo_task_id: string | null }

const GLB_MAGIC = [0x67, 0x6c, 0x54, 0x46] // "glTF"

/**
 * Starts the Tripo task for an image that is waiting (or failed), with the credits held for it. Resolves to false when
 * it was already started; the caller then releases its hold.
 */
export async function startBuild(svc: SupabaseClient, v: VersionRow, holdId: string | null = null): Promise<boolean> {
  const claim = await svc
    .from('versions')
    .update({ status: 'generating', error: null, tripo_task_id: null, build_hold_id: holdId })
    .eq('id', v.id)
    .in('status', ['image_ready', 'failed'])
    .not('image_path', 'is', null)
    .select('id')
  if (claim.error) throw claim.error
  if (claim.data.length === 0) return false

  try {
    const link = await svc.storage.from('images').createSignedUrl(v.image_path as string, 15 * 60)
    if (link.error) throw link.error
    // The free stand-in picks its sample model from the dish's title; the real service never sees it.
    const hint = usingTripo() ? '' : ((await svc.from('dishes').select('title').eq('id', v.dish_id).maybeSingle()).data?.title ?? '')
    const task = await startModel(link.data.signedUrl, hint)
    await svc.from('versions').update({ tripo_task_id: task }).eq('id', v.id).eq('status', 'generating')
  } catch (error) {
    await fail(svc, v.id, error instanceof TripoError ? error.message : 'The 3D service could not be reached. Try again.')
    if (!(error instanceof TripoError)) console.error('[fuddo] tripo start failed:', error)
  }
  return true
}

/** Moves a building version along: still running (with progress), failed, or downloaded and stored as ready. */
export async function advanceBuild(svc: SupabaseClient, chefId: string, v: VersionRow, buildCost = 0): Promise<number | null> {
  // shortcut: a version left "generating" with no task (the server died between claiming and starting) stays
  // stuck until the chef retries; add a timeout if that is ever seen.
  if (v.status !== 'generating' || !v.tripo_task_id) return null
  let state
  try {
    state = await checkModel(v.tripo_task_id)
  } catch (error) {
    // A failed status check is not a failed build: keep waiting and ask again on the next poll.
    console.error('[fuddo] tripo status check failed:', error)
    return null
  }
  if (state.status === 'running') return state.progress
  if (state.status === 'failed') {
    await fail(svc, v.id, state.error)
    return null
  }

  try {
    const raw = await downloadModel(state.modelUrl)
    if (!GLB_MAGIC.every((b, i) => raw[i] === b)) throw new TripoError('Tripo returned something that is not a 3D model.')
    // A model that cannot be compressed is still stored: a slower first load beats no model.
    const bytes = await compressGlb(raw).catch((error) => {
      console.error('[fuddo] compressing the model failed, storing it as it came:', error)
      return raw
    })
    const path = `${chefId}/${v.dish_id}/v${v.number}-${crypto.randomUUID()}.glb`
    const up = await svc.storage.from('models').upload(path, bytes, { contentType: 'model/gltf-binary' })
    if (up.error) throw up.error
    // The cost of every paid build is kept on the version (model_cost_usd) and written to the server log.
    console.info(`[fuddo] 3D model stored: version ${v.id}, ${bytes.byteLength} bytes, cost ${state.costUsd ?? 'unknown'} USD`)
    // shortcut: two polls finishing at the same moment both upload; only the first one's file is kept in the row.
    const done = await svc
      .from('versions')
      .update({ status: 'ready', model_path: path, model_cost_usd: state.costUsd, error: null })
      .eq('id', v.id)
      .eq('status', 'generating')
      .select('build_hold_id')
    // Only the poll that marked it ready settles, and settling a hold twice changes nothing anyway.
    if (done.data?.[0]) await settleCredits(svc, done.data[0].build_hold_id, buildCost)
  } catch (error) {
    // Tripo keeps the model for 7 days, so the next poll simply tries the download again.
    console.error('[fuddo] storing the tripo model failed:', error)
  }
  return 100
}

async function fail(svc: SupabaseClient, id: string, error: string) {
  const failed = await svc.from('versions').update({ status: 'failed', error: error.slice(0, 500) }).eq('id', id).eq('status', 'generating').select('build_hold_id')
  if (failed.data?.[0]) await releaseCredits(svc, failed.data[0].build_hold_id)
}
