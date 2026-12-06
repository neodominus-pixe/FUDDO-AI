import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { SAMPLE_DISHES } from '@/lib/chef/sample'
import ChefStudio from '@/components/chef/ChefStudio'

// The new chef studio. It lives at /chef while it is built and takes over /studio once it works end to end.
export const metadata: Metadata = { title: 'Chef studio — FUDDO AI' }

// Depends on who is signed in, so it can never be prerendered.
export const dynamic = 'force-dynamic'

export default async function ChefPage() {
  const user = await currentUser()
  if (!user) redirect('/auth?next=/chef')
  // Consultants get the library of approved dishes (phase 6); until then, the home page.
  if (user.role === 'consultant') redirect('/')
  // shortcut: sample dishes until the chat and generation routes exist (phases 3 and 4).
  return <ChefStudio name={user.name} role={user.role} initialDishes={SAMPLE_DISHES} />
}
