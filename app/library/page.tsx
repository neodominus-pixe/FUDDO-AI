import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { userClient } from '@/lib/backend/supabase'
import { listLibrary } from '@/lib/chef/store'
import Library from '@/components/chef/Library'

// The consultant's library of dishes the chefs approved.
export const metadata: Metadata = { title: 'Dish library — FUDDO-AI' }
export const dynamic = 'force-dynamic'

export default async function LibraryPage() {
  const user = await currentUser()
  if (!user) redirect('/auth?next=/library')
  if (user.role !== 'consultant') redirect(user.role === 'chef' ? '/studio' : '/')
  return <Library name={user.name} email={user.email} avatarUrl={user.avatarUrl ?? null} items={await listLibrary(await userClient())} />
}
