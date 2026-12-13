import { apiError, apiSuccess, route } from '@/lib/api-response'
import { guard } from '@/lib/auth'
import { avatarUrl, userClient } from '@/lib/backend/supabase'
import { sniffImage } from '@/lib/image-sniff'
import { enforceRate } from '@/lib/quota'

export const runtime = 'nodejs'

// The profile photo. It lives in the public media bucket under the person's own folder (media/<id>/avatar-<uuid>),
// which Row Level Security already limits to them; the profile row points at it. A new photo replaces the old file.

const MAX_BYTES = 5 * 1024 * 1024
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const

async function currentPath(sb: Awaited<ReturnType<typeof userClient>>, id: string): Promise<string | null> {
  const { data } = await sb.from('profiles').select('*').eq('id', id).maybeSingle()
  return typeof data?.avatar_path === 'string' ? data.avatar_path : null
}

export const POST = route(async (req: Request) => {
  const g = await guard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const file = (await req.formData().catch(() => null))?.get('photo')
  if (!(file instanceof File)) return apiError('Choose a photo to upload.', 400)
  if (file.size > MAX_BYTES) return apiError('That photo is over 5 MB. Try a smaller one.', 400)
  const bytes = new Uint8Array(await file.arrayBuffer())
  // The bytes decide what the file is, not the name or the type the browser claims.
  const mime = sniffImage(bytes)
  if (!mime) return apiError('Use a JPEG, PNG or WebP photo.', 400)

  const sb = await userClient()
  const previous = await currentPath(sb, g.user.id)
  const path = `${g.user.id}/avatar-${crypto.randomUUID()}.${EXT[mime]}`
  const up = await sb.storage.from('media').upload(path, bytes, { contentType: mime })
  if (up.error) throw up.error
  const saved = await sb.from('profiles').update({ avatar_path: path }).eq('id', g.user.id)
  if (saved.error) {
    await sb.storage.from('media').remove([path])
    throw saved.error
  }
  if (previous) await sb.storage.from('media').remove([previous])
  return apiSuccess({ avatarUrl: avatarUrl(sb, path) })
})

export const DELETE = route(async (req: Request) => {
  const g = await guard(req)
  if ('response' in g) return g.response
  await enforceRate(g.user.id, 'poll')

  const sb = await userClient()
  const previous = await currentPath(sb, g.user.id)
  const saved = await sb.from('profiles').update({ avatar_path: null }).eq('id', g.user.id)
  if (saved.error) throw saved.error
  if (previous) await sb.storage.from('media').remove([previous])
  return apiSuccess({ avatarUrl: null })
})
