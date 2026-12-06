import { redirect } from 'next/navigation'

// The studio used to be built here; it now lives at /studio. This keeps old links working.
export default function ChefPage() {
  redirect('/studio')
}
