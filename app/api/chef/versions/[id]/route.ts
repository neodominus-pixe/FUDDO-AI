import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { requireService, userClient } from '@/lib/backend/supabase'
import { advanceBuild, type VersionRow } from '@/lib/chef/build'
import { chefGuard } from '@/lib/chef/guard'
import { getDish } from '@/lib/chef/store'
import { enforceRate } from '@/lib/quota'

// The studio asks here every few seconds while a model is building, including after a page refresh. Each ask moves
// the build along: progress, a failure to show, or the finished model downloaded and stored.

export const maxDuration = 120 // downloading and storing a finished model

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

  const progress = await advanceBuild(requireService(), g.user.id, v)
  return apiSuccess({ progress, dish: await getDish(sb, v.dish_id) })
})
