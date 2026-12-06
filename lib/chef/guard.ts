import { apiError } from '@/lib/api-response'
import { guard } from '@/lib/auth'

/** Signed in, a same-site request, and a chef: the studio's API is for chefs only. */
export async function chefGuard(request: Request) {
  const g = await guard(request)
  if ('response' in g) return g
  if (g.user.role !== 'chef') return { response: apiError('The studio is for chefs.', 403) }
  return g
}
