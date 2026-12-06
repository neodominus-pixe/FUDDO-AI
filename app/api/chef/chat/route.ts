import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { apiError, apiSuccess, route } from '@/lib/api-response'
import { requireService, userClient } from '@/lib/backend/supabase'
import { decide, imagePrompt, makeImage, OpenAIError, usingOpenAI, type Picture } from '@/lib/chef/ai'
import { chefGuard } from '@/lib/chef/guard'
import { getDish } from '@/lib/chef/store'
import { sniffImage } from '@/lib/image-sniff'
import { enforceRate, generationQuota } from '@/lib/quota'

// One chat message from the chef: save it, decide what it asks for, and when it asks for a dish or a change, make
// the dish image and add it as a new version waiting for the chef's approval.
//
// The chef's own rows (dish, message, photo) are written as the chef, so Row Level Security checks them. Versions,
// dish images and assistant messages are written with the service key: chefs cannot create them directly.

export const maxDuration = 180 // an image takes 20 to 60 seconds

const PHOTO_MAX_BYTES = 12 * 1024 * 1024
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const

export const POST = route(async (req: NextRequest) => {
  const g = await chefGuard(req)
  if ('response' in g) return g.response
  const uid = g.user.id
  await enforceRate(uid, 'chat')

  if (Number(req.headers.get('content-length') ?? 0) > PHOTO_MAX_BYTES + 64 * 1024) return apiError('That photo is larger than the 12 MB limit.', 413)
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return apiError('Expected a message.', 400)
  }

  const text = String(form.get('text') ?? '').trim()
  if (text.length > 4000) return apiError('That message is too long. Keep it under 4,000 characters.', 400)
  const dishField = form.get('dishId')
  const dishId = dishField ? z.uuid().safeParse(dishField) : null
  if (dishId && !dishId.success) return apiError('Dish not found.', 404)

  let photo: Picture | null = null
  const file = form.get('photo')
  if (file instanceof File && file.size > 0) {
    if (file.size > PHOTO_MAX_BYTES) return apiError('That photo is larger than the 12 MB limit.', 413)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mime = sniffImage(bytes)
    if (!mime) return apiError('Use a JPEG, PNG or WebP photo.', 415)
    photo = { bytes, mime }
  }
  if (!text && !photo) return apiError('Write a message or add a photo.', 400)

  const sb = await userClient()
  const svc = requireService()

  // The dish this message continues, if any, and its latest version (whose image a change edits).
  const current = dishId ? await getDish(sb, dishId.data) : null
  if (dishId && !current) return apiError('Dish not found.', 404)
  type Base = { id: string; number: number; image_path: string | null }
  const latest = current
    ? ((await sb.from('versions').select('id, number, image_path').eq('dish_id', current.id).order('number', { ascending: false }).limit(1).maybeSingle()).data as Base | null)
    : null
  // A change continues from the version the chef is looking at (any of them), not always the newest.
  const fromField = form.get('versionId')
  const from = z.uuid().safeParse(fromField)
  const base =
    current && from.success && from.data !== latest?.id
      ? (((await sb.from('versions').select('id, number, image_path').eq('dish_id', current.id).eq('id', from.data).maybeSingle()).data as Base | null) ?? latest)
      : latest

  const history = current?.messages.map((m) => ({ sender: m.sender, text: m.text })) ?? []
  const decision = await decide(history, text, { hasImage: Boolean(latest?.image_path), hasPhoto: Boolean(photo) })

  // A different dish in the middle of another one's chat starts its own dish.
  let dish = current
  if (!dish || (decision.action === 'new' && latest)) {
    const title = (text || 'Dish from a photo').slice(0, 60)
    const created = await sb.from('dishes').insert({ title }).select('id').single()
    if (created.error) throw created.error
    dish = { id: created.data.id, title, updatedAt: '', messages: [], versions: [] }
  }
  const editing = decision.action === 'change' && dish.id === current?.id ? base : null

  let photoPath: string | null = null
  if (photo) {
    photoPath = `${uid}/${dish.id}/${crypto.randomUUID()}.${EXT[photo.mime]}`
    const up = await sb.storage.from('photos').upload(photoPath, photo.bytes, { contentType: photo.mime })
    if (up.error) throw up.error
  }
  const said = await sb.from('messages').insert({ dish_id: dish.id, sender: 'chef', text, photo_path: photoPath })
  if (said.error) throw said.error

  const reply = async (words: string, versionId: string | null = null) => {
    const r = await svc.from('messages').insert({ dish_id: dish.id, sender: 'assistant', text: words, version_id: versionId })
    if (r.error) throw r.error
    await svc.from('dishes').update({ updated_at: new Date().toISOString() }).eq('id', dish.id)
  }

  if (decision.action === 'question') {
    await reply(decision.reply)
    return apiSuccess({ dish: await getDish(sb, dish.id) })
  }

  // The image: an edit of the previous version, a recreation of the chef's photo, or made from the words alone.
  const references: Picture[] = []
  if (editing?.image_path) {
    const prev = await svc.storage.from('images').download(editing.image_path)
    if (prev.error) throw prev.error
    const bytes = new Uint8Array(await prev.data.arrayBuffer())
    const mime = sniffImage(bytes)
    if (mime) references.push({ bytes, mime })
  }
  if (photo) references.push(photo)

  if (usingOpenAI()) await generationQuota(uid).beforePaid?.()
  let picture: Picture
  try {
    picture = await makeImage(imagePrompt(decision, references.length > 0), references, uid)
  } catch (error) {
    // The chef sees why, in the chat, and can try again with the same words.
    const why = error instanceof OpenAIError ? error.message : 'The image service did not answer.'
    if (!(error instanceof OpenAIError)) console.error('[fuddo] chef image failed:', error)
    await reply(`I could not make the image: ${why}`)
    return apiSuccess({ dish: await getDish(sb, dish.id) })
  }

  // The new version is always numbered after the newest one, even when it continues from an older version.
  const number = dish.id === current?.id && latest ? latest.number + 1 : 1
  const imagePath = `${uid}/${dish.id}/v${number}-${crypto.randomUUID()}.${EXT[picture.mime]}`
  const stored = await svc.storage.from('images').upload(imagePath, picture.bytes, { contentType: picture.mime })
  if (stored.error) throw stored.error

  const version = await svc
    .from('versions')
    .insert({ dish_id: dish.id, number, parent_id: editing?.id ?? null, prompt: text || decision.imagePrompt, image_path: imagePath, status: 'image_ready' })
    .select('id')
    .single()
  // shortcut: two sends at the same moment race for the same number; the second is refused and can be sent again.
  if (version.error?.code === '23505') return apiError('Another change to this dish is still being made. Send yours again in a moment.', 409)
  if (version.error) throw version.error

  await reply(decision.reply, version.data.id)
  return apiSuccess({ dish: await getDish(sb, dish.id) })
})
