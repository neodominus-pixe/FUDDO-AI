'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import SettingsDialog from '@/components/SettingsDialog'

// Who is signed in, as a circle with their initials and their name beside it (on a collapsed rail, the circle alone).
// Clicking it opens a small menu, headed by their email: Settings (profile and appearance), any links the screen
// wants to offer, and Sign out. Closes on Escape, on a click elsewhere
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
  links = [],
  placement = 'down',
  block = false,
  email,
  compact = false,
  avatarUrl,
}: {
  name: string
  /** The profile photo, shown in the circle instead of the initials. */
  avatarUrl?: string | null
  /** Shown at the top of the menu, as the account the menu belongs to. */
  email?: string
  /** Avatar only: for a collapsed sidebar rail. */
  compact?: boolean
  links?: MenuLink[]
  /** Which way the menu opens: below the button (a top bar) or above it (the bottom of a sidebar). */
  placement?: 'down' | 'up'
  /** Fill the width of the container (a sidebar) instead of fitting the name. */
  block?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(false)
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

  const item = 'flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-sunken active:bg-rule focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60'

  return (
    <div ref={root} className={`relative ${block ? 'w-full' : ''}`} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact ? `Account: ${name}` : undefined}
        className={`flex min-h-11 items-center gap-2.5 text-left hover:bg-sunken active:bg-rule focus-visible:outline-2 focus-visible:outline-brand ${compact ? 'justify-center rounded-full p-1' : block ? 'w-full rounded-lg py-1 pl-1.5 pr-2.5' : 'rounded-full py-1 pl-1 pr-3'}`}
      >
        <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-brand text-[13px] font-semibold text-on-brand" aria-hidden="true">
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" className="size-full object-cover" />
          ) : (
            initials(name)
          )}
        </span>
        {compact ? null : (
          <>
            <span className={`min-w-0 truncate text-sm font-medium ${block ? 'flex-1' : 'max-w-[10rem]'}`}>{name}</span>
            <svg viewBox="0 0 20 20" className={`size-4 shrink-0 text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="m5 8 5 5 5-5" />
            </svg>
          </>
        )}
      </button>

      {/* Always in the page and shown by opacity and a small scale, so it opens and closes smoothly; hidden, it cannot be focused. */}
      {(
        <div
          ref={menu}
          data-open={open}
          role="menu"
          aria-label="Account"
          className={`absolute z-50 w-60 rounded-xl border border-rule bg-raised p-1.5 shadow-[0_12px_32px_var(--shadow-deep)] transition-[opacity,transform,visibility] duration-150 ease-out data-[open=false]:pointer-events-none data-[open=false]:invisible data-[open=false]:scale-95 data-[open=false]:opacity-0 ${placement === 'up' ? 'bottom-full mb-2 origin-bottom-left' : 'top-full mt-2 origin-top-right'} ${block || compact ? 'left-0' : 'right-0'}`}
        >
          {/* Who this is. The role lives in Settings > Profile. */}
          {email ? (
            <>
              <p className="truncate px-2.5 pb-2 pt-1.5 text-xs text-muted">{email}</p>
              <div className="-mx-1.5 mb-1.5 border-t border-rule" role="separator" />
            </>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              close(false)
              setSettings(true)
            }}
          >
            <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="10" cy="10" r="2.6" />
              <path d="M10 2.75v2M10 15.25v2M2.75 10h2M15.25 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M15.1 4.9l-1.4 1.4M6.3 13.7l-1.4 1.4" />
            </svg>
            Settings
          </button>
          {links.map((l) => (
            <Link key={l.href} href={l.href} role="menuitem" className={item} onClick={() => close(false)}>
              <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {/* A shield with a person in front of it: the shield stops where the person begins. */}
                <path d="M14 7.4V5.1L8.5 2.75 3 5.1v4.1c0 3.3 2.2 6 5.4 7.1" />
                <circle cx="14" cy="11" r="2.1" />
                <path d="M10.25 17.25c.3-1.9 1.85-3 3.75-3s3.45 1.1 3.75 3" />
              </svg>
              {l.label}
            </Link>
          ))}
          <div className="-mx-1.5 my-1.5 border-t border-rule" role="separator" />
          <button type="button" role="menuitem" className={item} disabled={busy} onClick={signOut}>
            <svg viewBox="0 0 20 20" className="size-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h3M12.5 13.5 16 10l-3.5-3.5M16 10H8" />
            </svg>
            {busy ? 'Signing out…' : 'Sign out'}
          </button>
          {error ? (
            <p role="alert" className="px-3 py-2 text-xs text-danger">
              {error}
            </p>
          ) : null}
        </div>
      )}
      <SettingsDialog
        open={settings}
        onClose={() => {
          setSettings(false)
          trigger.current?.focus()
        }}
      />
    </div>
  )
}
