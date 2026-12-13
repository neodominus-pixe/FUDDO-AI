'use client'

import { useState } from 'react'
import Link from 'next/link'
import Logo from '@/components/Logo'
import AccountMenu from '@/components/AccountMenu'
import DishViewer from '@/components/chef/DishViewer'
import type { LibraryItem } from '@/lib/chef/types'

// The consultant's library: every dish a chef approved. Opening one loads its 3D model (not before, so the page stays
// light); "Pick" saves the choice for this consultant, and picking again takes it back.

export default function Library({ name, email, avatarUrl, items }: { name: string; email: string; avatarUrl: string | null; items: LibraryItem[] }) {
  const [picked, setPicked] = useState(() => new Set(items.filter((i) => i.picked).map((i) => i.versionId)))
  const [open, setOpen] = useState<string | null>(null)
  const [view, setView] = useState<'all' | 'picked'>('all')
  const [error, setError] = useState<string | null>(null)

  async function toggle(id: string) {
    setError(null)
    const res = await fetch('/api/library/picks', {
      method: picked.has(id) ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versionId: id }),
    }).catch(() => null)
    if (!res?.ok) return setError('Could not save your pick. Check your connection and try again.')
    setPicked((p) => {
      const next = new Set(p)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  const shown = view === 'picked' ? items.filter((i) => picked.has(i.versionId)) : items

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-3 sm:px-6">
        <Link href="/" className="-mx-1.5 inline-block px-1.5 py-1.5" aria-label="FUDDO-AI home">
          <Logo tagline={null} size={32} className="logo-compact" />
        </Link>
        <AccountMenu name={name} email={email} avatarUrl={avatarUrl} />
      </header>

      <main className="mx-auto max-w-6xl p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Dish library</h1>
            <p className="mt-1 text-sm text-muted">
              {items.length} approved {items.length === 1 ? 'dish' : 'dishes'}, {picked.size} picked. Open one to turn it around in 3D.
            </p>
          </div>
          <div className="segmented" role="group" aria-label="Show">
            <button type="button" aria-pressed={view === 'all'} data-active={view === 'all'} onClick={() => setView('all')}>
              All dishes
            </button>
            <button type="button" aria-pressed={view === 'picked'} data-active={view === 'picked'} onClick={() => setView('picked')}>
              Picked
            </button>
          </div>
        </div>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        ) : null}

        {shown.length === 0 ? (
          <p className="mx-auto mt-16 max-w-sm text-center text-sm text-muted">
            {items.length === 0 ? 'No approved dishes yet. They appear here as soon as a chef approves one.' : 'You have not picked a dish yet. Choose All dishes and pick the ones you like.'}
          </p>
        ) : (
          <ul className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
            {shown.map((i) => (
              <li key={i.versionId} className="flex flex-col gap-3 rounded-xl border border-rule bg-raised p-3">
                <div className="relative aspect-[4/3] overflow-hidden rounded-[4px] border border-rule bg-stage">
                  {open === i.versionId && i.model ? (
                    <DishViewer url={i.model} transform={i.transform} />
                  ) : i.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={i.image} alt={`${i.title}, version ${i.number}`} className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold">{i.title}</h2>
                  <p className="text-xs text-muted">Version {i.number}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {i.model ? (
                    <button type="button" onClick={() => setOpen(open === i.versionId ? null : i.versionId)} aria-pressed={open === i.versionId} className="btn btn-secondary btn-sm">
                      {open === i.versionId ? 'Show the picture' : 'View in 3D'}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => toggle(i.versionId)} aria-pressed={picked.has(i.versionId)} className={`btn btn-sm ${picked.has(i.versionId) ? 'btn-primary' : 'btn-secondary'}`}>
                    {picked.has(i.versionId) ? 'Picked' : 'Pick this dish'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}
