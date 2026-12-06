import type { NextRequest } from 'next/server'
import { apiSuccess, route } from '@/lib/api-response'
import { userClient } from '@/lib/backend/supabase'
import { chefGuard } from '@/lib/chef/guard'
import { listDishes } from '@/lib/chef/store'

/** The chef's dishes for the history sidebar, newest first. */
export const GET = route(async (req: NextRequest) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  return apiSuccess({ dishes: await listDishes(await userClient(), g.user.id) })
})
