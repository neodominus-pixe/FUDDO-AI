import type { SupabaseClient } from '@supabase/supabase-js'
import type { Dish, LibraryItem, Message, Version } from './types'

// Reading dishes for the studio. Every query runs as the signed-in chef, so Row Level Security decides what comes
// back; files come back as short-lived signed links because the buckets are private.

const LINK_SECONDS = 60 * 60

type DishRow = { id: string; title: string; updated_at: string }
type MessageRow = { id: string; sender: 'chef' | 'assistant'; text: string; photo_path: string | null; version_id: string | null; created_at: string }
type VersionRow = {
  id: string; number: number; parent_id: string | null; prompt: string; status: Version['status']
  image_path: string | null; model_path: string | null; error: string | null; transform: Version['transform']; approved_at: string | null
  model_cost_usd: number | string | null
  ingredients: string[] | null; change_note: string | null; provider: string | null
}

/** The signed-in person's own dishes. (An administrator can read everyone's, but their studio lists only their own.) */
export async function listDishes(sb: SupabaseClient, chefId: string): Promise<Dish[]> {
  const { data, error } = await sb.from('dishes').select('id, title, updated_at').eq('chef_id', chefId).order('updated_at', { ascending: false }).limit(200)
  if (error) throw error
  return (data as DishRow[]).map((d) => ({ id: d.id, title: d.title, updatedAt: d.updated_at, messages: [], versions: [] }))
}

/** One dish with its whole chat and every version, or null when the chef cannot see it. */
export async function getDish(sb: SupabaseClient, id: string): Promise<Dish | null> {
  const [dish, messages, versions] = await Promise.all([
    sb.from('dishes').select('id, title, updated_at').eq('id', id).maybeSingle(),
    sb.from('messages').select('id, sender, text, photo_path, version_id, created_at').eq('dish_id', id).order('created_at'),
    sb.from('versions').select('id, number, parent_id, prompt, status, image_path, model_path, error, transform, approved_at, model_cost_usd, ingredients, change_note, provider').eq('dish_id', id).order('number'),
  ])
  for (const r of [dish, messages, versions]) if (r.error) throw r.error
  if (!dish.data) return null

  const m = messages.data as MessageRow[]
  const v = versions.data as VersionRow[]
  const [photos, images, models] = await Promise.all([
    links(sb, 'photos', m.map((x) => x.photo_path)),
    links(sb, 'images', v.map((x) => x.image_path)),
    links(sb, 'models', v.map((x) => x.model_path)),
  ])

  const d = dish.data as DishRow
  return {
    id: d.id,
    title: d.title,
    updatedAt: d.updated_at,
    messages: m.map(
      (x): Message => ({ id: x.id, sender: x.sender, text: x.text, photo: x.photo_path ? photos[x.photo_path] ?? null : null, versionId: x.version_id, createdAt: x.created_at }),
    ),
    versions: v.map(
      (x): Version => ({
        id: x.id,
        number: x.number,
        parentId: x.parent_id,
        prompt: x.prompt,
        status: x.status,
        image: x.image_path ? images[x.image_path] ?? null : null,
        model: x.model_path ? models[x.model_path] ?? null : null,
        error: x.error,
        transform: x.transform ?? {},
        approvedAt: x.approved_at,
        modelCostUsd: x.model_cost_usd === null ? null : Number(x.model_cost_usd),
        ingredients: x.ingredients ?? [],
        changeNote: x.change_note,
        provider: x.provider,
      }),
    ),
  }
}

async function links(sb: SupabaseClient, bucket: string, paths: Array<string | null>): Promise<Record<string, string>> {
  const wanted = [...new Set(paths.filter((p): p is string => Boolean(p)))]
  if (wanted.length === 0) return {}
  const { data, error } = await sb.storage.from(bucket).createSignedUrls(wanted, LINK_SECONDS)
  if (error) throw error
  return Object.fromEntries(data.flatMap((l) => (l.signedUrl && l.path ? [[l.path, l.signedUrl] as const] : [])))
}

type LibraryRow = {
  id: string; number: number; image_path: string | null; model_path: string | null
  transform: Version['transform']; approved_at: string; dishes: { title: string } | null
}

/** Every approved version, newest approval first, with this consultant's picks marked. Run as the consultant. */
export async function listLibrary(sb: SupabaseClient): Promise<LibraryItem[]> {
  const [versions, picks] = await Promise.all([
    sb.from('versions').select('id, number, image_path, model_path, transform, approved_at, dishes(title)').not('approved_at', 'is', null).order('approved_at', { ascending: false }).limit(200),
    sb.from('picks').select('version_id'),
  ])
  for (const r of [versions, picks]) if (r.error) throw r.error
  const v = versions.data as unknown as LibraryRow[]
  const picked = new Set((picks.data as { version_id: string }[]).map((p) => p.version_id))
  const [images, models] = await Promise.all([links(sb, 'images', v.map((x) => x.image_path)), links(sb, 'models', v.map((x) => x.model_path))])
  return v.map((x) => ({
    versionId: x.id,
    title: x.dishes?.title ?? 'Dish',
    number: x.number,
    image: x.image_path ? images[x.image_path] ?? null : null,
    model: x.model_path ? models[x.model_path] ?? null : null,
    transform: x.transform ?? {},
    approvedAt: x.approved_at,
    picked: picked.has(x.id),
  }))
}
