// The chef studio's data, in the shape of its database tables (supabase/migrations/20261206000100_chef_studio.sql).

type VersionStatus = 'image_ready' | 'generating' | 'ready' | 'failed'

/** Whole-dish edits, saved on the version without making a new file. */
export type Transform = {
  /** 0.5 to 1.5; 1 is the model as built. */
  scale?: number
  /** Degrees around the vertical axis, -180 to 180. */
  rotation?: number
  /** Hue shift in degrees, -180 to 180. */
  hue?: number
}

export type Message = {
  id: string
  sender: 'chef' | 'assistant'
  text: string
  /** A photo the chef attached (a storage path, or a URL while showing sample data). */
  photo?: string | null
  /** The version an assistant message presents, if it shows a dish image. */
  versionId?: string | null
  createdAt: string
}

export type Version = {
  id: string
  number: number
  parentId: string | null
  prompt: string
  status: VersionStatus
  /** The dish image (a storage path, or a URL while showing sample data). */
  image: string | null
  /** The 3D model, once Tripo has built it. */
  model: string | null
  error: string | null
  transform: Transform
  approvedAt: string | null
  /** What Tripo charged for the 3D model, in USD, once it is built. */
  modelCostUsd?: number | null
  /** Everything on the plate, from the bottom up. */
  ingredients?: string[]
  /** What this version changed ("Removed tomato"); absent for a new dish. */
  changeNote?: string | null
  /** Which AI made it: claude, openai, gemini, or mock for a free sample. */
  provider?: string | null
}

export type Dish = {
  id: string
  title: string
  updatedAt: string
  messages: Message[]
  versions: Version[]
}

export const DEFAULT_TRANSFORM: Required<Transform> = { scale: 1, rotation: 0, hue: 0 }

/** The dishes grouped for the history sidebar: today's first, then everything earlier, newest first in each. */
export function groupByDay(dishes: Pick<Dish, 'id' | 'updatedAt'>[], now = new Date()) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const sorted = [...dishes].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  return [
    { label: 'Today', dishes: sorted.filter((d) => Date.parse(d.updatedAt) >= startOfToday) },
    { label: 'Earlier', dishes: sorted.filter((d) => Date.parse(d.updatedAt) < startOfToday) },
  ].filter((g) => g.dishes.length > 0)
}

/** An approved version as a consultant sees it in the library. */
export type LibraryItem = {
  versionId: string
  title: string
  number: number
  image: string | null
  model: string | null
  transform: Transform
  approvedAt: string
  /** Whether this consultant has picked it. */
  picked: boolean
}
