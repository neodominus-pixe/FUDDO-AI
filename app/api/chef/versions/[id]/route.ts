import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { requireService, userClient } from '@/lib/backend/supabase'
import { advanceBuild, type VersionRow } from '@/lib/chef/build'
import { chefGuard } from '@/lib/chef/guard'
import { getDish } from '@/lib/chef/store'
import { creditCosts } from '@/lib/credits'
import { enforceRate } from '@/lib/quota'

// The studio asks here every few seconds while a model is building, including after a page refresh. Each ask moves
// the build along: progress, a failure to show, or the finished model downloaded and stored.

export const maxDuration = 120 // downloading and storing a finished model

// The chef's changes to a version: whole-dish edits (stored in versions.transform, so no new model file is made;
// {} is "reset") or approving and unapproving it for consultants.
const Edits = z.strictObject({
  scale: z.number().min(0.5).max(1.5).optional(),
  rotation: z.number().min(-180).max(180).optional(),
  hue: z.number().min(-180).max(180).optional(),
})

export const PATCH = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const id = z.uuid().safeParse((await params).id)
  const body = await req.json().catch(() => null)
  const change = z.union([z.strictObject({ transform: Edits }), z.strictObject({ approved: z.boolean() })]).safeParse(body)
  if (!id.success || !change.success) return apiError('Those edits are not valid.', 400)

  // As the signed-in chef: row-level security lets them change only the edits and approval of their own versions,
  // and the database refuses to approve a version whose 3D model is not finished.
  const sb = await userClient()
  const set = 'transform' in change.data ? { transform: change.data.transform } : { approved_at: change.data.approved ? new Date().toISOString() : null }
  const done = await sb.from('versions').update(set).eq('id', id.data).select('id, approved_at')
  if (done.error?.code === '23514') return apiError('Build the 3D model before approving this version.', 409)
  if (done.error) throw done.error
  if (done.data.length === 0) return apiError('Version not found.', 404)
  return apiSuccess({ approvedAt: done.data[0].approved_at })
})

export const GET = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const id = z.uuid().safeParse((await params).id)
  const sb = await userClient()
  const found = id.success
    ? await sb.from('versions').select('id, dish_id, number, status, image_path, tripo_task_id').eq('id', id.data).maybeSingle()
    : null
  if (found?.error) throw found.error
  const v = found?.data as VersionRow | null | undefined
  if (!v) return apiError('Version not found.', 404)

  const svc = requireService()
  const progress = await advanceBuild(svc, g.user.id, v, v.status === 'generating' ? (await creditCosts(svc)).build : 0)
  return apiSuccess({ progress, dish: await getDish(sb, v.dish_id) })
})
