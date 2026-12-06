import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { userClient } from '@/lib/backend/supabase'
import { consultantGuard } from '@/lib/chef/guard'
import { enforceRate } from '@/lib/quota'

// A consultant picks an approved dish, or takes the pick back. Written as the consultant, so row-level security
// decides: only their own picks, and only of versions that are approved.

const Body = z.strictObject({ versionId: z.uuid() })

async function parse(req: NextRequest) {
  return Body.safeParse(await req.json().catch(() => null))
}

export const POST = route(async (req: NextRequest) => {
  const g = await consultantGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')
  const body = await parse(req)
  if (!body.success) return apiError('Choose a dish to pick.', 400)

  // Picking twice is fine: the second time changes nothing.
  const done = await (await userClient()).from('picks').upsert({ version_id: body.data.versionId }, { onConflict: 'version_id,consultant_id', ignoreDuplicates: true })
  if (done.error?.code === '42501') return apiError('That dish is not available to pick.', 404)
  if (done.error) throw done.error
  return apiSuccess({ picked: true })
})

export const DELETE = route(async (req: NextRequest) => {
  const g = await consultantGuard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')
  const body = await parse(req)
  if (!body.success) return apiError('Choose a dish.', 400)

  const done = await (await userClient()).from('picks').delete().eq('version_id', body.data.versionId)
  if (done.error) throw done.error
  return apiSuccess({ picked: false })
})
