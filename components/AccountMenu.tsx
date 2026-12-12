'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import ThemeToggle from '@/components/ThemeToggle'

// Who is signed in, as a circle with their initials and their name beside it. Clicking it opens a small menu: any
// links the screen wants to offer, the light or dark switch, and Sign out. Closes on Escape, on a click elsewhere
// and after a choice; the arrow keys move between the items.

type MenuLink = { href: string; label: string }

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?'

export default function AccountMenu({
  name,
  detail,
  links = [],
  placement = 'down',
  block = false,
}: {
  name: string
  /** A second line under the name inside the menu, such as the person's role. */
  detail?: string
  links?: MenuLink[]
  /** Which way the menu opens: below the button (a top bar) or above it (the bottom of a sidebar). */
  placement?: 'down' | 'up'
  /** Fill the width of the container (a sidebar) instead of fitting the name. */
  block?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"], .theme-toggle') ?? [])]

  function close(refocus: boolean) {
    setOpen(false)
    if (refocus) trigger.current?.focus()
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      close(true)
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && open) {
      e.preventDefault()
      const all = items()
      const at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
    }
  }

  async function signOut() {
    setBusy(true)
    setError('')
    const res = await fetch('/api/auth/signout', { method: 'POST' }).catch(() => null)
    if (!res?.ok) {
      setBusy(false)
      setError('Could not sign out. Try again.')
      return
    }
    router.push('/auth')
    router.refresh() // drop any server-rendered page that still holds the signed-in user
  }

  const item = 'flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-3 rounded-sm px-3 text-left text-sm hover:bg-sunken active:bg-rule focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60'

  return (
    <div ref={root} className={`relative ${block ? 'w-full' : ''}`} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex min-h-11 items-center gap-2.5 rounded-full py-1 pl-1 pr-3 text-left hover:bg-sunken active:bg-rule focus-visible:outline-2 focus-visible:outline-brand ${block ? 'w-full' : ''}`}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-sm font-semibold text-on-brand" aria-hidden="true">
          {initials(name)}
        </span>
        <span className={`min-w-0 truncate text-sm font-medium ${block ? 'flex-1' : 'max-w-[10rem]'}`}>{name}</span>
        <svg viewBox="0 0 20 20" className={`size-4 shrink-0 text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 8 5 5 5-5" />
        </svg>
      </button>

      {/* Always in the page and shown by opacity and a small scale, so it opens and closes smoothly; hidden, it cannot be focused. */}
      {(
        <div
          ref={menu}
          data-open={open}
          role="menu"
          aria-label="Account"
          className={`absolute z-50 w-60 rounded-xl border border-rule bg-raised p-1.5 shadow-[0_12px_32px_var(--shadow-deep)] transition-[opacity,transform,visibility] duration-150 ease-out data-[open=false]:pointer-events-none data-[open=false]:invisible data-[open=false]:scale-95 data-[open=false]:opacity-0 ${placement === 'up' ? 'bottom-full mb-2 origin-bottom-left' : 'top-full mt-2 origin-top-right'} ${block ? 'left-0' : 'right-0'}`}
        >
          {detail ? <p className="px-3 py-2 text-xs text-muted">{detail}</p> : null}
          {links.map((l) => (
            <Link key={l.href} href={l.href} role="menuitem" className={item} onClick={() => close(false)}>
              {l.label}
            </Link>
          ))}
          {/* The same light and dark switch as everywhere else, kept open so the change is seen as it happens. */}
          <div className="flex min-h-9 pointer-coarse:min-h-11 items-center justify-between gap-3 px-3">
            <span className="text-sm">Dark mode</span>
            <ThemeToggle />
          </div>
          <div className="my-1 border-t border-rule" role="separator" />
          <button type="button" role="menuitem" className={`${item} text-danger hover:bg-danger-soft`} disabled={busy} onClick={signOut}>
            {busy ? 'Signing out…' : 'Sign out'}
          </button>
          {error ? (
            <p role="alert" className="px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
