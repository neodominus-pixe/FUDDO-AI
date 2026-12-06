import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { userClient } from '@/lib/backend/supabase'
import { getDish, listDishes } from '@/lib/chef/store'
import ChefStudio from '@/components/chef/ChefStudio'

// The new chef studio. It lives at /chef while it is built and takes over /studio once it works end to end.
export const metadata: Metadata = { title: 'Chef studio — FUDDO AI' }

// Depends on who is signed in, so it can never be prerendered.
export const dynamic = 'force-dynamic'

export default async function ChefPage() {
  const user = await currentUser()
  if (!user) redirect('/auth?next=/chef')
  // Consultants get the library of approved dishes (phase 6); until then, the home page.
  if (user.role !== 'chef') redirect('/')

  // The sidebar lists every dish; the newest one opens with its whole chat.
  const sb = await userClient()
  const dishes = await listDishes(sb)
  const first = dishes[0] ? await getDish(sb, dishes[0].id) : null
  return <ChefStudio name={user.name} role={user.role} initialDishes={first ? [first, ...dishes.slice(1)] : dishes} />
}
