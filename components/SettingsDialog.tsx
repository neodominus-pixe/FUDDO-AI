'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import ThemeToggle from '@/components/ThemeToggle'

// Settings, as a pop-up over whatever screen is open: Profile (photo, first and last name, username) and
// Appearance (light or dark). Opened from the account menu. A native <dialog>, so focus stays inside, Escape closes
// it and the page behind cannot be clicked.

type Profile = { firstName: string; lastName: string; username: string; email: string; role: string; avatarUrl: string | null }
type Section = 'profile' | 'ai' | 'appearance'
type AiState = { provider: string | null; sampleMode: boolean; providers: { id: string; name: string; ready: boolean }[] }

// Where each AI sends the chef's words and photos, said once, where the choice is made.
const AI_NOTES: Record<string, string> = {
  claude: 'Your messages and photos go to Anthropic. Dish images are drawn by OpenAI or Gemini.',
  openai: 'Your messages, photos and dish images go to OpenAI.',
  gemini: 'Your messages, photos and dish images go to Google.',
}

const ROLE_NAMES: Record<string, string> = { chef: 'Chef', consultant: 'Consultant', admin: 'Administrator' }
const PHOTO_TYPES = 'image/jpeg,image/png,image/webp'

export default function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [section, setSection] = useState<Section>('profile')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      aria-labelledby="settings-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      // Keys stay inside: Escape closes this, not the menu or drawer the dialog was opened from.
      onKeyDown={(e) => e.stopPropagation()}
      // A click on the dim backdrop (the dialog element itself, outside its panel) closes it.
      onClick={(e) => e.target === ref.current && onClose()}
      className="settings-dialog m-auto h-[min(640px,92dvh)] w-[min(880px,94vw)] overflow-hidden rounded-2xl border border-rule bg-raised p-0 text-ink shadow-[0_24px_64px_var(--shadow-deep)] max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:border-0"
    >
      {open ? (
        <div className="flex h-full flex-col">
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-rule pl-5 pr-3">
            <h2 id="settings-title" className="text-base font-semibold">
              Settings
            </h2>
            <button type="button" onClick={onClose} aria-label="Close settings" className="grid size-9 place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
              <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <path d="m5 5 10 10M15 5 5 15" />
              </svg>
            </button>
          </header>

          <div className="flex min-h-0 flex-1 max-sm:flex-col">
            <nav className="shrink-0 border-rule p-3 sm:w-52 sm:border-r max-sm:border-b" aria-label="Settings sections">
              <ul className="flex gap-1 sm:flex-col">
                <NavItem icon={<UserIcon />} label="Profile" active={section === 'profile'} onClick={() => setSection('profile')} />
                <NavItem icon={<SparkIcon />} label="AI" active={section === 'ai'} onClick={() => setSection('ai')} />
                <NavItem icon={<PaletteIcon />} label="Appearance" active={section === 'appearance'} onClick={() => setSection('appearance')} />
              </ul>
            </nav>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{section === 'profile' ? <ProfileSection /> : section === 'ai' ? <AiSection /> : <AppearanceSection />}</div>
          </div>
        </div>
      ) : null}
    </dialog>
  )
}

function NavItem({ icon, label, active, onClick }: { icon: ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <li className="max-sm:flex-1">
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? 'page' : undefined}
        className="flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-muted hover:bg-sunken hover:text-ink aria-[current=page]:bg-sunken aria-[current=page]:font-medium aria-[current=page]:text-ink focus-visible:outline-2 focus-visible:outline-brand max-sm:justify-center"
      >
        {icon}
        {label}
      </button>
    </li>
  )
}

// One setting: what it is on the left (with an optional hint), the control on the right; stacked on a phone.
function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-rule py-4 max-sm:flex-col max-sm:items-stretch max-sm:gap-2.5">
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-sm font-medium">
            {label}
          </label>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
      </div>
      <div className="shrink-0 sm:w-64">{children}</div>
    </div>
  )
}

const field =
  'block h-10 w-full rounded-lg border border-rule bg-sunken px-3 text-base text-ink outline-none transition-colors placeholder:text-muted focus:border-brand md:text-sm'

function ProfileSection() {
  const router = useRouter()
  const [saved, setSaved] = useState<Profile | null>(null)
  const [form, setForm] = useState({ firstName: '', lastName: '', username: '' })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [status, setStatus] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  const photoInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    fetch('/api/account')
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => null) }))
      .then(({ ok, body }) => {
        if (!live) return
        if (!ok || !body?.profile) return setLoadError(body?.error ?? 'Could not load your profile. Try again.')
        setSaved(body.profile)
        setForm({ firstName: body.profile.firstName, lastName: body.profile.lastName, username: body.profile.username })
      })
      .catch(() => live && setLoadError('Could not load your profile. Check your connection and try again.'))
    return () => {
      live = false
    }
  }, [])

  if (loadError) return <p className="p-6 text-sm text-danger">{loadError}</p>
  if (!saved) return <p className="p-6 text-sm text-muted" role="status">Loading your profile…</p>

  const dirty = form.firstName !== saved.firstName || form.lastName !== saved.lastName || form.username !== saved.username
  const initial = (form.firstName.trim()[0] ?? saved.email[0] ?? '?').toUpperCase()

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setStatus(null)
    const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) }).catch(() => null)
    const body = await res?.json().catch(() => null)
    setBusy(false)
    if (!res?.ok) return setStatus({ kind: 'error', text: body?.error ?? 'Could not save. Check your connection and try again.' })
    const next = { ...form, firstName: form.firstName.trim(), lastName: form.lastName.trim(), username: body.username }
    setForm(next)
    setSaved((s) => (s ? { ...s, ...next } : s))
    setStatus({ kind: 'ok', text: 'Profile saved' })
    router.refresh() // the name in the sidebars and menus comes from the server
  }

  async function photo(file: File | null) {
    setStatus(null)
    setPhotoBusy(true)
    let res: Response | null
    if (file) {
      const body = new FormData()
      body.set('photo', file)
      res = await fetch('/api/account/photo', { method: 'POST', body }).catch(() => null)
    } else {
      res = await fetch('/api/account/photo', { method: 'DELETE' }).catch(() => null)
    }
    const data = await res?.json().catch(() => null)
    setPhotoBusy(false)
    if (!res?.ok) return setStatus({ kind: 'error', text: data?.error ?? 'Could not update the photo. Try again.' })
    setSaved((s) => (s ? { ...s, avatarUrl: data.avatarUrl } : s))
    router.refresh()
  }

  return (
    <form onSubmit={save} className="flex min-h-full flex-col">
      <div className="flex-1 px-6 pb-4 pt-5 max-sm:px-4">
        <h3 className="text-base font-semibold">Profile</h3>

        <Row label="Profile photo" hint="JPEG, PNG or WebP, up to 5 MB">
          <div className="flex items-center gap-3 sm:justify-end">
            <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-full bg-brand text-lg font-semibold text-on-brand">
              {saved.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={saved.avatarUrl} alt="Your profile photo" className="size-full object-cover" />
              ) : (
                <span aria-hidden="true">{initial}</span>
              )}
            </span>
            <button type="button" className="btn btn-secondary btn-sm min-h-9 pointer-coarse:min-h-11" disabled={photoBusy} onClick={() => photoInput.current?.click()}>
              {photoBusy ? 'Uploading…' : saved.avatarUrl ? 'Change' : 'Upload'}
            </button>
            {saved.avatarUrl ? (
              <button type="button" className="btn btn-ghost btn-sm min-h-9 pointer-coarse:min-h-11 text-muted" disabled={photoBusy} onClick={() => photo(null)}>
                Remove
              </button>
            ) : null}
            <input
              ref={photoInput}
              type="file"
              accept={PHOTO_TYPES}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null
                e.target.value = ''
                if (file) photo(file)
              }}
            />
          </div>
        </Row>

        <Row label="First name" htmlFor="settings-first">
          <input id="settings-first" className={field} value={form.firstName} maxLength={50} required autoComplete="given-name" onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
        </Row>
        <Row label="Last name" htmlFor="settings-last">
          <input id="settings-last" className={field} value={form.lastName} maxLength={50} autoComplete="family-name" onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
        </Row>
        <Row label="Username" hint="3 to 30 letters, numbers, dots or underscores" htmlFor="settings-username">
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-sm text-muted" aria-hidden="true">
              @
            </span>
            <input
              id="settings-username"
              className={`${field} pl-7`}
              value={form.username}
              maxLength={30}
              placeholder="yourname"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase().replace(/\s/g, '') })}
            />
          </div>
        </Row>
        <Row label="Email">
          <p className="truncate text-sm text-muted sm:text-right">{saved.email}</p>
        </Row>
        <Row label="Role">
          <p className="text-sm text-muted sm:text-right">{ROLE_NAMES[saved.role] ?? saved.role}</p>
        </Row>
      </div>

      {/* Stays in view while the rows scroll, so Save is always one move away. */}
      <div className="sticky bottom-0 flex items-center justify-end gap-4 border-t border-rule bg-raised px-6 py-3 max-sm:px-4">
        {status ? (
          <p role={status.kind === 'error' ? 'alert' : 'status'} className={`mr-auto text-sm ${status.kind === 'error' ? 'text-danger' : 'text-muted'}`}>
            {status.text}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary btn-md disabled:opacity-50" disabled={!dirty || busy || !form.firstName.trim()}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}

function AiSection() {
  const [ai, setAi] = useState<AiState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let live = true
    fetch('/api/account')
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => null) }))
      .then(({ ok, body }) => {
        if (!live) return
        if (!ok || !body?.ai) return setError(body?.error ?? 'Could not load your AI settings. Try again.')
        setAi(body.ai)
      })
      .catch(() => live && setError('Could not load your AI settings. Check your connection and try again.'))
    return () => {
      live = false
    }
  }, [])

  async function choose(id: string) {
    if (!ai) return
    const before = ai.provider
    setAi({ ...ai, provider: id })
    setSaved(false)
    setError(null)
    const res = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aiProvider: id }) }).catch(() => null)
    if (res?.ok) return setSaved(true)
    const body = await res?.json().catch(() => null)
    setAi((a) => (a ? { ...a, provider: before } : a))
    setError(body?.error ?? 'Could not save your choice. Try again.')
  }

  if (error && !ai) return <p className="p-6 text-sm text-danger">{error}</p>
  if (!ai) return <p className="p-6 text-sm text-muted" role="status">Loading your AI settings…</p>

  return (
    <div className="px-6 pb-6 pt-5 max-sm:px-4">
      <h3 className="text-base font-semibold">AI</h3>
      <p className="mt-1 max-w-prose text-sm text-muted">The AI that reads your messages in the studio and plans each dish. You can change it at any time.</p>
      {ai.sampleMode ? (
        <p className="mt-4 max-w-prose rounded-lg border border-rule bg-sunken px-3 py-2 text-sm">
          Free samples are on: the studio answers with sample images and models, and nothing is charged.
        </p>
      ) : null}
      <fieldset className="mt-5">
        <legend className="sr-only">Choose the studio’s AI</legend>
        <div className="flex flex-col gap-2">
          {ai.providers.map((p) => (
            <label
              key={p.id}
              className={`flex items-start gap-3 rounded-lg border p-3 ${ai.provider === p.id ? 'border-brand shadow-[0_0_0_1px_var(--brand)]' : 'border-rule'} ${p.ready ? 'cursor-pointer hover:bg-sunken' : 'opacity-60'}`}
            >
              <input type="radio" name="ai-provider" value={p.id} checked={ai.provider === p.id} disabled={!p.ready} onChange={() => choose(p.id)} className="mt-1 accent-[var(--brand)]" />
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {p.name}
                  {p.ready ? null : <span className="ml-2 text-xs font-normal text-muted">Not set up yet</span>}
                </span>
                <span className="mt-0.5 block text-xs text-muted">{AI_NOTES[p.id]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {ai.provider === null ? <p className="mt-3 text-xs text-muted">Not chosen yet: the studio uses the first AI that is set up.</p> : null}
      <p className={`mt-3 text-sm ${error ? 'text-danger' : 'text-muted'}`} role={error ? 'alert' : 'status'}>
        {error ?? (saved ? 'Saved' : '')}
      </p>
    </div>
  )
}

function AppearanceSection() {
  return (
    <div className="px-6 pt-5 max-sm:px-4">
      <h3 className="text-base font-semibold">Appearance</h3>
      <Row label="Dark mode" hint="Saved in this browser">
        <div className="flex sm:justify-end">
          <ThemeToggle />
        </div>
      </Row>
    </div>
  )
}

function UserIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="10" cy="7" r="3.25" />
      <path d="M3.75 16.5c.9-2.9 3.4-4.5 6.25-4.5s5.35 1.6 6.25 4.5" strokeLinecap="round" />
    </svg>
  )
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 2.75 11.6 8.4l5.65 1.6-5.65 1.6L10 17.25 8.4 11.6 2.75 10l5.65-1.6L10 2.75Z" />
    </svg>
  )
}

function PaletteIcon() {
  return (
    <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M10 3a7 7 0 1 0 0 14c1 0 1.5-.6 1.5-1.4 0-1.1-.9-1.4-.9-2.3 0-.8.6-1.3 1.5-1.3H14a3 3 0 0 0 3-3C17 5.6 13.9 3 10 3Z" strokeLinejoin="round" />
      <circle cx="6.5" cy="9" r=".9" fill="currentColor" stroke="none" />
      <circle cx="9" cy="6.2" r=".9" fill="currentColor" stroke="none" />
      <circle cx="12.6" cy="6.6" r=".9" fill="currentColor" stroke="none" />
    </svg>
  )
}
