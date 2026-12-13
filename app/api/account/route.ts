import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { guard } from '@/lib/auth'
import { avatarUrl, userClient } from '@/lib/backend/supabase'
import { PROVIDER_NAMES, PROVIDERS, providerReady, sampleMode } from '@/lib/chef/ai'
import { enforceRate } from '@/lib/quota'

export const runtime = 'nodejs'

// The Settings > Profile and Settings > AI screens. Everything goes through the signed-in person's own client, so Row
// Level Security limits it to their own row and to the columns they may change (names, username, photo, AI).

const Profile = z.strictObject({
  firstName: z.string().trim().min(1, 'Enter a first name.').max(50, 'Keep the first name under 50 characters.'),
  lastName: z.string().trim().max(50, 'Keep the last name under 50 characters.'),
  // Empty means no username. Stored lower-case, so @Chef and @chef are the same person.
  username: z
    .string()
    .trim()
    .toLowerCase()
    .refine((u) => u === '' || /^[a-z0-9._]{3,30}$/.test(u), 'Usernames are 3 to 30 letters, numbers, dots or underscores.'),
})

const AiChoice = z.strictObject({ aiProvider: z.enum(['claude', 'openai', 'gemini']) })

export const GET = route(async (req: Request) => {
  const g = await guard(req)
  if ('response' in g) return g.response
  const sb = await userClient()
  const { data, error } = await sb.from('profiles').select('*').eq('id', g.user.id).maybeSingle()
  if (error) throw error
  if (!data) return apiError('Profile not found.', 404)
  return apiSuccess({
    profile: {
      firstName: data.first_name ?? data.name ?? '',
      lastName: data.last_name ?? '',
      username: data.username ?? '',
      email: g.user.email,
      role: g.user.role,
      avatarUrl: avatarUrl(sb, data.avatar_path),
    },
    // Which AI this person uses, and which ones are set up on this server (free samples count as set up).
    ai: {
      provider: data.ai_provider ?? null,
      sampleMode: sampleMode(),
      providers: PROVIDERS.map((id) => ({ id, name: PROVIDER_NAMES[id], ready: providerReady(id) })),
    },
  })
})

export const PATCH = route(async (req: Request) => {
  const g = await guard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const raw = await req.json().catch(() => null)
  const ai = AiChoice.safeParse(raw)
  if (ai.success) {
    const sb = await userClient()
    const done = await sb.from('profiles').update({ ai_provider: ai.data.aiProvider }).eq('id', g.user.id).select('ai_provider')
    if (done.error) throw done.error
    if (done.data.length === 0) return apiError('Profile not found.', 404)
    return apiSuccess({ aiProvider: done.data[0].ai_provider })
  }

  const body = Profile.safeParse(raw)
  if (!body.success) return apiError(body.error.issues[0]?.message ?? 'Check the profile details.', 400)
  const { firstName, lastName, username } = body.data

  const sb = await userClient()
  const done = await sb
    .from('profiles')
    .update({ first_name: firstName, last_name: lastName || null, username: username || null })
    .eq('id', g.user.id)
    .select('name, username')
  if (done.error?.code === '23505') return apiError('That username is taken. Try another one.', 409)
  if (done.error?.code === '23514') return apiError('Check the profile details.', 400)
  if (done.error) throw done.error
  if (done.data.length === 0) return apiError('Profile not found.', 404)
  return apiSuccess({ name: done.data[0].name, username: done.data[0].username ?? '' })
})
