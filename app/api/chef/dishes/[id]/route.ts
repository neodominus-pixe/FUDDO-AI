import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { userClient } from '@/lib/backend/supabase'
import { chefGuard } from '@/lib/chef/guard'
import { getDish } from '@/lib/chef/store'

/** One dish with its chat and versions. Row Level Security returns nothing for someone else's dish. */
export const GET = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  const id = z.uuid().safeParse((await params).id)
  const dish = id.success ? await getDish(await userClient(), id.data) : null
  if (!dish) return apiError('Dish not found.', 404)
  return apiSuccess({ dish })
})
