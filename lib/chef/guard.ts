import { apiError } from '@/lib/api-response'
import { guard } from '@/lib/auth'

async function roleGuard(request: Request, role: 'chef' | 'consultant', message: string) {
  const g = await guard(request)
  if ('response' in g) return g
  if (g.user.role !== role) return { response: apiError(message, 403) }
  return g
}

/** Signed in, a same-site request, and a chef: the studio's API is for chefs only. */
export const chefGuard = (request: Request) => roleGuard(request, 'chef', 'The studio is for chefs.')

/** The same for consultants: the library and picks. */
export const consultantGuard = (request: Request) => roleGuard(request, 'consultant', 'The library is for consultants.')
