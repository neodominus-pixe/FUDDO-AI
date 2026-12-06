import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'

// Depends on who is signed in, so it can never be prerendered (a build must not need the database).
export const dynamic = 'force-dynamic'

// The studio is full height and carries its own account area (name, role, sign out), so there is no bar above it.
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser()
  if (!user) redirect('/auth?next=/studio')
  return children
}
