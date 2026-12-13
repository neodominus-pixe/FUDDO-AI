import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { userClient } from '@/lib/backend/supabase'
import { getDish, listDishes } from '@/lib/chef/store'
import { usingTripo } from '@/lib/chef/tripo'
import { creditCosts } from '@/lib/credits'
import ChefStudio from '@/components/chef/ChefStudio'

// The studio: a chef describes a dish, approves its image, builds the 3D model and approves a version for consultants.
export const metadata: Metadata = { title: 'Studio — FUDDO-AI' }

// Depends on who is signed in, so it can never be prerendered.
export const dynamic = 'force-dynamic'

export default async function StudioPage() {
  const user = await currentUser()
  if (!user) redirect('/auth?next=/studio')
  // Consultants browse the library of approved dishes. Chefs and administrators use the studio.
  if (user.role === 'consultant') redirect('/library')

  // The sidebar lists every dish; the newest one opens with its whole chat.
  const sb = await userClient()
  const dishes = await listDishes(sb, user.id)
  const first = dishes[0] ? await getDish(sb, dishes[0].id) : null
  // Administrators are never charged, and free sample models cost nothing, so neither sees a price on the button.
  const buildCost = usingTripo() && user.role !== 'admin' ? (await creditCosts(sb)).build : 0
  return (
    <ChefStudio
      name={user.name}
      email={user.email}
      avatarUrl={user.avatarUrl ?? null}
      role={user.role}
      initialDishes={first ? [first, ...dishes.slice(1)] : dishes}
      buildCost={buildCost}
    />
  )
}
