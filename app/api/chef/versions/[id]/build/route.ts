import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { backend } from '@/lib/backend'
import { requireService, userClient } from '@/lib/backend/supabase'
import { startBuild, type VersionRow } from '@/lib/chef/build'
import { chefGuard } from '@/lib/chef/guard'
import { getDish } from '@/lib/chef/store'
import { usingTripo } from '@/lib/chef/tripo'
import { creditCosts, holdCredits, releaseCredits } from '@/lib/credits'
import { enforceRate } from '@/lib/quota'

// "Build 3D model": hands the version's approved image to Tripo. A double click, or a second tab, finds the version
// already building and starts nothing new, so a model is never paid for twice.

// Spending limits: a burst cap and a daily cap per chef, so one account cannot run up the Tripo bill.
const PAID_BUILDS_PER_HOUR = 20
const PAID_BUILDS_PER_DAY = 60

export const POST = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'build')

  const id = z.uuid().safeParse((await params).id)
  const sb = await userClient()
  // Read as the chef: Row Level Security only returns their own versions.
  const found = id.success
    ? await sb.from('versions').select('id, dish_id, number, status, image_path, tripo_task_id').eq('id', id.data).maybeSingle()
    : null
  if (found?.error) throw found.error
  const v = found?.data as VersionRow | null | undefined
  if (!v) return apiError('Version not found.', 404)
  if (!v.image_path) return apiError('This version has no image to build from.', 400)

  if (usingTripo() && ['image_ready', 'failed'].includes(v.status)) {
    if (await backend.limiter.hit(`build-hour:${g.user.id}`, PAID_BUILDS_PER_HOUR, 60 * 60_000)) {
      return apiError('You have reached the hourly limit for 3D builds. It resets within the hour.', 429, 'quota', undefined, { 'Retry-After': '3600' })
    }
    if (await backend.limiter.hit(`build-day:${g.user.id}`, PAID_BUILDS_PER_DAY, 24 * 60 * 60_000)) {
      return apiError('You have reached the daily limit for 3D builds. It resets within a day.', 429, 'quota', undefined, { 'Retry-After': '86400' })
    }
  }
  // Credits are held only for a build that can start; a version already building starts nothing and keeps its hold.
  const svc = requireService()
  const cost = usingTripo() && ['image_ready', 'failed'].includes(v.status) ? (await creditCosts(svc)).build : 0
  const hold = await holdCredits(svc, g.user.id, cost, '3D model', v.id)
  try {
    if (!(await startBuild(svc, v, hold))) await releaseCredits(svc, hold)
  } catch (error) {
    await releaseCredits(svc, hold)
    throw error
  }
  return apiSuccess({ dish: await getDish(sb, v.dish_id) })
})
