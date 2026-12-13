import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { requireService, userClient } from '@/lib/backend/supabase'
import { chefGuard } from '@/lib/chef/guard'
import { getDish } from '@/lib/chef/store'
import { releaseCredits } from '@/lib/credits'
import { enforceRate } from '@/lib/quota'

/** One dish with its chat and versions. Row Level Security returns nothing for someone else's dish. */
export const GET = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  const id = z.uuid().safeParse((await params).id)
  const dish = id.success ? await getDish(await userClient(), id.data) : null
  if (!dish) return apiError('Dish not found.', 404)
  return apiSuccess({ dish })
})

/** Rename a dish. As the signed-in chef, so Row Level Security allows only their own dish, and only its title. */
export const PATCH = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const id = z.uuid().safeParse((await params).id)
  const body = z.strictObject({ title: z.string().trim().min(1).max(200) }).safeParse(await req.json().catch(() => null))
  if (!id.success || !body.success) return apiError('Give the dish a name of 1 to 200 characters.', 400)

  const done = await (await userClient()).from('dishes').update({ title: body.data.title }).eq('id', id.data).select('id, title')
  if (done.error) throw done.error
  if (done.data.length === 0) return apiError('Dish not found.', 404)
  return apiSuccess({ title: done.data[0].title })
})

// Where a dish's files live: <chef id>/<dish id>/ in each of these buckets (see the chat and build routes).
const DISH_BUCKETS = ['photos', 'images', 'models'] as const

/**
 * Delete a dish for good. The row goes as the signed-in chef, so Row Level Security allows only their own; its chat,
 * versions and consultants' picks follow by cascade. Its photos, images and 3D models are then removed from storage.
 */
export const DELETE = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const id = z.uuid().safeParse((await params).id)
  if (!id.success) return apiError('Dish not found.', 404)

  // A model still building would never settle once its version is gone, so its held credits are noted first.
  const sb = await userClient()
  const building = await sb.from('versions').select('build_hold_id').eq('dish_id', id.data).eq('status', 'generating')
  const gone = await sb.from('dishes').delete().eq('id', id.data).select('id')
  if (gone.error) throw gone.error
  if (gone.data.length === 0) return apiError('Dish not found.', 404)

  // The dish is already gone for the chef; a file that fails to delete only leaves an orphan, so it is logged, not raised.
  const svc = requireService()
  for (const v of building.data ?? []) await releaseCredits(svc, v.build_hold_id)
  const folder = `${g.user.id}/${id.data}`
  for (const bucket of DISH_BUCKETS) {
    const listed = await svc.storage.from(bucket).list(folder, { limit: 1000 })
    const paths = (listed.data ?? []).map((f) => `${folder}/${f.name}`)
    const removed = paths.length ? await svc.storage.from(bucket).remove(paths) : null
    if (listed.error || removed?.error) console.error(`[fuddo] could not clear ${bucket}/${folder}:`, listed.error ?? removed?.error)
  }
  return apiSuccess({})
})
