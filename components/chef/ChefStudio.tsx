'use client'

import { useEffect, useMemo, useRef, useState, type FormEvent, Fragment } from 'react'
import { boldRuns, chatBlocks } from '@/lib/chef/chat-text'
import Link from 'next/link'
import Logo from '@/components/Logo'
import AccountMenu from '@/components/AccountMenu'
import DishViewer from '@/components/chef/DishViewer'
import { DEFAULT_TRANSFORM, groupByDay, type Dish, type Transform, type Version } from '@/lib/chef/types'
import { type Role } from '@/lib/roles'
import { useMediaQuery } from '@/lib/client/hooks'

// The chef studio: history on the left, the chat in the middle, the dish and its versions on the right.
// Below 1024px the history becomes a drawer and the chat and the 3D view share the screen as two tabs.

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const PHOTO_MAX_BYTES = 12 * 1024 * 1024
// Starting points for an empty studio: tapping one fills the message box, so the chef edits before sending.
const STARTERS = [
  'Seared duck breast, celeriac purée, cherry jus',
  'Burrata, heirloom tomatoes, basil oil',
  'Miso black cod, pickled cucumber, sesame',
]

/** A new dish before its first message: the server creates it when that message is sent. */
const DRAFT: Dish = { id: '', title: 'New dish', updatedAt: '', messages: [], versions: [] }

export default function ChefStudio({
  name,
  email,
  avatarUrl,
  role,
  initialDishes,
  buildCost,
}: {
  name: string
  email: string
  avatarUrl: string | null
  role: Role
  initialDishes: Dish[]
  /** Credits a 3D build costs; 0 for free samples. */
  buildCost: number
}) {
  const [dishes, setDishes] = useState(initialDishes)
  const [dishId, setDishId] = useState<string | null>(initialDishes[0]?.id ?? null)
  const [versionPick, setVersionPick] = useState<Record<string, string>>({})
  const [tab, setTab] = useState<'chat' | 'model'>('chat')
  const [drawer, setDrawer] = useState(false)
  // Desktop only: the sidebar can fold to a slim rail. The choice is remembered in this browser.
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => {
    // localStorage only exists in the browser, so the saved choice is read after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(localStorage.getItem('fuddo-sidebar') === 'collapsed')
  }, [])
  function toggleSidebar() {
    setCollapsed((c) => {
      try {
        localStorage.setItem('fuddo-sidebar', c ? 'open' : 'collapsed')
      } catch {}
      return !c
    })
  }
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState<string | null>(null)

  const dish = dishId === null ? DRAFT : (dishes.find((d) => d.id === dishId) ?? null)
  const latest = dish?.versions.at(-1) ?? null
  const version = dish?.versions.find((v) => v.id === versionPick[dish.id]) ?? latest

  function updateVersion(versionId: string, change: Partial<Version>) {
    if (!dish?.id) return
    setDishes((all) => all.map((d) => (d.id === dish.id ? { ...d, versions: d.versions.map((v) => (v.id === versionId ? { ...v, ...change } : v)) } : d)))
  }

  function newDish() {
    setDishId(null)
    setOpenError(null)
    setDrawer(false)
    setTab('chat')
  }

  // Renamed at once in the list; put back if the server refuses.
  async function renameDish(id: string, title: string): Promise<string | null> {
    const before = dishes.find((d) => d.id === id)?.title
    setDishes((all) => all.map((d) => (d.id === id ? { ...d, title } : d)))
    const res = await fetch(`/api/chef/dishes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) }).catch(() => null)
    if (res?.ok) return null
    setDishes((all) => all.map((d) => (d.id === id && before ? { ...d, title: before } : d)))
    return (await res?.json().catch(() => null))?.error ?? 'Could not rename the dish. Check your connection and try again.'
  }

  // Gone from the list only once the server has deleted it; deleting the open dish leaves a fresh one.
  async function deleteDish(id: string): Promise<string | null> {
    const res = await fetch(`/api/chef/dishes/${id}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) return (await res?.json().catch(() => null))?.error ?? 'Could not delete the dish. Check your connection and try again.'
    setDishes((all) => all.filter((d) => d.id !== id))
    if (dishId === id) newDish()
    return null
  }

  async function openDish(id: string) {
    setDishId(id)
    setDrawer(false)
    setOpenError(null)
    if (dishes.find((d) => d.id === id)?.messages.length) return
    setOpening(true)
    const res = await fetch(`/api/chef/dishes/${id}`).catch(() => null)
    const body = await res?.json().catch(() => null)
    setOpening(false)
    if (!res?.ok || !body?.dish) return setOpenError(body?.error ?? 'Could not open this dish. Check your connection and try again.')
    setDishes((all) => all.map((d) => (d.id === id ? body.dish : d)))
  }

  // Edits show at once and are saved a moment after the last slider move (one request per version, not per pixel).
  const saves = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  function editVersion(v: Version, transform: Transform) {
    updateVersion(v.id, { transform })
    setSaveState('saving')
    clearTimeout(saves.current.get(v.id))
    saves.current.set(
      v.id,
      setTimeout(async () => {
        saves.current.delete(v.id)
        const res = await fetch(`/api/chef/versions/${v.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transform }),
        }).catch(() => null)
        setSaveError(res?.ok ? null : 'Your edits could not be saved. Check your connection and move a slider again.')
        setSaveState(res?.ok ? 'saved' : 'idle')
      }, 600),
    )
  }

  // Approving (or taking approval back) is saved on the server; the page shows what the server says.
  const [approveError, setApproveError] = useState<string | null>(null)
  async function approve(v: Version) {
    setApproveError(null)
    const res = await fetch(`/api/chef/versions/${v.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: !v.approvedAt }),
    }).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok) return setApproveError(body?.error ?? 'Could not change the approval. Try again.')
    updateVersion(v.id, { approvedAt: body.approvedAt ?? null })
  }

  const replaceDish = (d: Dish) => setDishes((all) => all.map((x) => (x.id === d.id ? d : x)))

  // "Build 3D model": the server starts the Tripo task (once, however often it is clicked) and the poll below follows it.
  const [buildError, setBuildError] = useState<string | null>(null)
  async function build(v: Version) {
    setBuildError(null)
    const res = await fetch(`/api/chef/versions/${v.id}/build`, { method: 'POST' }).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok || !body?.dish) return setBuildError(body?.error ?? 'Could not start the 3D build. Try again.')
    replaceDish(body.dish)
  }

  // Deleting a version: the files go with it, the others keep their numbers, and the newest one left is shown.
  async function deleteVersion(v: Version) {
    const what = v.model ? 'dish image and 3D model are' : 'dish image is'
    const approved = v.approvedAt ? ' Consultants will no longer see it.' : ''
    if (!confirm(`Delete version ${v.number}? Its ${what} deleted too.${approved} This cannot be undone.`)) return
    setBuildError(null)
    const res = await fetch(`/api/chef/versions/${v.id}`, { method: 'DELETE' }).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok || !body?.dish) return setBuildError(body?.error ?? 'Could not delete the version. Try again.')
    replaceDish(body.dish)
    setVersionPick((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== body.dish.id)))
  }

  // While any version of the open dish is building, ask every few seconds how it is going. This also resumes after a
  // page refresh, because the version is still "generating" in the database.
  const [progress, setProgress] = useState<Record<string, number>>({})
  const building = dish?.versions.find((v) => v.status === 'generating')?.id ?? null
  useEffect(() => {
    if (!building) return
    let stopped = false
    const tick = async () => {
      const res = await fetch(`/api/chef/versions/${building}`).catch(() => null)
      const body = await res?.json().catch(() => null)
      if (stopped || !res?.ok || !body?.dish) return
      if (typeof body.progress === 'number') setProgress((p) => ({ ...p, [building]: body.progress }))
      setDishes((all) => all.map((x) => (x.id === body.dish.id ? body.dish : x)))
    }
    const timer = setInterval(tick, 3000)
    void tick()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [building])

  /** Sends one chat message; resolves to an error to show, or null once the dish has been updated. */
  async function send(text: string, photo: File | null): Promise<string | null> {
    const form = new FormData()
    form.set('text', text)
    if (photo) form.set('photo', photo)
    if (dishId) form.set('dishId', dishId)
    if (dishId && version) form.set('versionId', version.id) // a change continues from the version being looked at
    const res = await fetch('/api/chef/chat', { method: 'POST', body: form }).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok || !body?.dish) return body?.error ?? 'Could not reach the studio. Check your connection and try again.'
    const updated: Dish = body.dish
    setDishes((all) => [updated, ...all.filter((d) => d.id !== updated.id)])
    setDishId(updated.id)
    // Show the newest version again, so a new image appears as soon as it exists.
    setVersionPick((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== updated.id)))
    return null
  }

  return (
    <div
      className={`flex h-dvh flex-col bg-paper text-ink lg:grid lg:transition-[grid-template-columns] lg:duration-200 lg:ease-out ${collapsed ? 'lg:grid-cols-[52px_minmax(0,1fr)_minmax(0,1.1fr)]' : 'lg:grid-cols-[248px_minmax(0,1fr)_minmax(0,1.1fr)]'}`}
    >
      {/* Phone and tablet: a bar with the drawer button, the dish name and the two tabs. */}
      <header className="flex items-center gap-2 border-b border-rule px-3 py-2 lg:hidden">
        <button type="button" onClick={() => setDrawer(true)} className="btn btn-secondary btn-sm" aria-label="Open dishes" aria-expanded={drawer}>
          Dishes
        </button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{dish?.title ?? 'No dish yet'}</h1>
        <div className="segmented shrink-0" role="tablist" aria-label="Show">
          <button type="button" role="tab" aria-selected={tab === 'chat'} data-active={tab === 'chat'} onClick={() => setTab('chat')}>
            Chat
          </button>
          <button type="button" role="tab" aria-selected={tab === 'model'} data-active={tab === 'model'} onClick={() => setTab('model')}>
            3D
          </button>
        </div>
      </header>

      {drawer ? <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setDrawer(false)} aria-hidden="true" /> : null}
      <History
        name={name}
        email={email}
        avatarUrl={avatarUrl}
        role={role}
        collapsed={collapsed}
        onToggle={toggleSidebar}
        dishes={dishes}
        current={dishId}
        open={drawer}
        onClose={() => setDrawer(false)}
        onNew={newDish}
        onOpen={openDish}
        onRename={renameDish}
        onDelete={deleteDish}
      />

      <section className={`${tab === 'chat' ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col border-rule lg:flex lg:border-r`} aria-label="Chat">
        {openError ? (
          <p role="alert" className="m-auto max-w-sm p-8 text-center text-sm text-danger">
            {openError}
          </p>
        ) : opening ? (
          <p role="status" className="m-auto p-8 text-sm text-muted">
            Opening the dish…
          </p>
        ) : dish ? (
          <Chat
            key={dish.id || 'draft'}
            dish={dish}
            onSend={send}
            onBuild={build}
            buildCost={buildCost}
            progress={progress}
            continuing={version && latest && version.id !== latest.id ? version.number : null}
            onUse={(v) => setVersionPick((p) => ({ ...p, [dish.id]: v.id }))}
            onShowModel={(v) => {
              setVersionPick((p) => ({ ...p, [dish.id]: v.id }))
              setTab('model')
            }}
          />
        ) : (
          <Empty onNew={newDish} />
        )}
      </section>

      <section className={`${tab === 'model' ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-sunken lg:flex`} aria-label="Dish">
        {dish && version ? (
          <DishPanel
            versions={dish.versions}
            version={version}
            onPick={(v) => {
              setVersionPick((p) => ({ ...p, [dish.id]: v.id }))
              setSaveState('idle')
            }}
            onApprove={approve}
            onDelete={deleteVersion}
            onTransform={editVersion}
            onBuild={build}
            buildCost={buildCost}
            progress={progress[version.id]}
            buildError={buildError ?? saveError ?? approveError}
            saveState={saveState}
          />
        ) : (
          <div className="m-auto flex w-full max-w-sm flex-col items-center p-8">
            {/* An empty plate at the pass: where the dish lands once it is described. */}
            <div className="studio-plate" aria-hidden="true" />
            <p className="mt-8 text-sm font-medium">Your dish is plated here</p>
            <ol className="mt-4 w-full max-w-64 list-decimal space-y-1.5 pl-5 text-sm text-muted marker:text-brand-ink">
              <li>Describe it in the chat</li>
              <li>Approve the dish image</li>
              <li>Build the 3D model and approve it for consultants</li>
            </ol>
          </div>
        )}
      </section>
    </div>
  )
}

function History({
  name,
  email,
  avatarUrl,
  role,
  collapsed,
  onToggle,
  dishes,
  current,
  open,
  onClose,
  onNew,
  onOpen,
  onRename,
  onDelete,
}: {
  name: string
  email: string
  avatarUrl: string | null
  role: Role
  /** Desktop: folded to a rail with the toggle, a new-dish button and the avatar. */
  collapsed: boolean
  onToggle: () => void
  dishes: Dish[]
  current: string | null
  open: boolean
  onClose: () => void
  onNew: () => void
  onOpen: (id: string) => void
  /** Resolve to an error message to show, or null when it worked. */
  onRename: (id: string, title: string) => Promise<string | null>
  onDelete: (id: string) => Promise<string | null>
}) {
  const groups = useMemo(() => groupByDay(dishes), [dishes])
  // The rail is a desktop layout; the phone drawer always opens in full.
  const desktop = useMediaQuery('(min-width: 1024px)')
  const rail = collapsed && desktop
  const [error, setError] = useState<string | null>(null)

  async function run(action: Promise<string | null>) {
    setError(null)
    setError(await action)
  }

  return (
    <aside
      className={`${open ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-40 w-[min(85vw,300px)] flex-col border-r border-rule bg-sunken text-ink lg:static lg:z-auto lg:flex lg:w-auto`}
      aria-label="Dishes"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      {/* Same height and divider as the chat's title bar beside it, so the two read as one header. */}
      <div className={`flex h-14 shrink-0 items-center gap-1 border-b border-rule ${rail ? 'justify-center' : 'px-3'}`}>
        <button
          type="button"
          onClick={onToggle}
          aria-label={rail ? 'Open sidebar' : 'Close sidebar'}
          aria-expanded={!rail}
          title={rail ? 'Open sidebar' : 'Close sidebar'}
          className="hidden size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-brand lg:grid"
        >
          <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.5" />
            <path d="M7.75 3.75v12.5" />
          </svg>
        </button>
        {rail ? null : (
          <Link href="/" className="inline-block px-1 py-1.5" aria-label="FUDDO-AI home">
            <Logo tagline={null} size={28} className="logo-compact" />
          </Link>
        )}
        {rail ? null : (
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm ml-auto lg:hidden" aria-label="Close dishes">
            Close
          </button>
        )}
      </div>

      {rail ? null : (
        <>
          <div className="px-3 pt-3">
            <button
              type="button"
              onClick={onNew}
              className="flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2.5 rounded-md px-2 text-sm font-medium hover:bg-raised active:bg-rule focus-visible:outline-2 focus-visible:outline-brand"
            >
              <span className="grid size-6 place-items-center rounded-full bg-brand text-on-brand" aria-hidden="true">
                <svg viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M10 4.5v11M4.5 10h11" />
                </svg>
              </span>
              New dish
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto overscroll-contain px-3 pt-4" aria-label="Your dishes">
            {error ? (
              <p role="alert" className="mb-3 px-2 text-xs text-danger">
                {error}
              </p>
            ) : null}
            {groups.map((group) => (
              <div key={group.label} className="mb-4">
                <h2 className="mb-1 px-2 text-xs text-muted">{group.label}</h2>
                <ul className="space-y-0.5">
                  {group.dishes.map((d) => (
                    <DishRow
                      key={d.id}
                      title={dishes.find((x) => x.id === d.id)?.title ?? ''}
                      current={d.id === current}
                      onOpen={() => onOpen(d.id)}
                      onRename={(title) => run(onRename(d.id, title))}
                      onDelete={() => run(onDelete(d.id))}
                    />
                  ))}
                </ul>
              </div>
            ))}
            {dishes.length === 0 ? <p className="px-2 text-sm text-muted">No dishes yet. Your first one appears here.</p> : null}
          </nav>

          <div className="border-t border-rule p-3">
            <AccountMenu
              name={name}
              email={email}
              avatarUrl={avatarUrl}
              links={role === 'admin' ? [{ href: '/admin', label: 'Admin panel' }] : []}
              placement="up"
              block
            />
          </div>
        </>
      )}
    </aside>
  )
}

// One dish in the sidebar. A "…" button (on hover, for the open dish, and always on touch screens) opens Rename and
// Delete. Rename edits the name in place: Enter saves, Escape cancels, clicking away saves.
function DishRow({
  title,
  current,
  onOpen,
  onRename,
  onDelete,
}: {
  title: string
  current: boolean
  onOpen: () => void
  onRename: (title: string) => void
  onDelete: () => void
}) {
  const [menu, setMenu] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const root = useRef<HTMLLIElement>(null)

  useEffect(() => {
    if (!menu) return
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [menu])

  function save() {
    setEditing(false)
    const next = draft.trim()
    if (next && next !== title) onRename(next)
    else setDraft(title)
  }

  const item = 'flex min-h-10 pointer-coarse:min-h-11 w-full items-center rounded-md px-3 text-left text-sm hover:bg-sunken active:bg-rule focus-visible:outline-2 focus-visible:outline-brand'

  return (
    <li
      ref={root}
      className="group relative"
      onKeyDown={(e) => {
        // Escape closes this row's menu or edit first, not the whole drawer.
        if (e.key === 'Escape' && (menu || editing)) {
          e.stopPropagation()
          setMenu(false)
          setEditing(false)
          setDraft(title)
        }
      }}
    >
      {editing ? (
        <input
          autoFocus
          value={draft}
          maxLength={200}
          aria-label="Dish name"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          className="min-h-9 w-full rounded-md border border-brand bg-raised px-2 text-sm outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={onOpen}
          aria-current={current ? 'page' : undefined}
          className="min-h-9 pointer-coarse:min-h-11 w-full truncate rounded-md py-2 pl-2 pr-9 text-left text-sm text-ink hover:bg-raised active:bg-rule aria-[current=page]:bg-raised aria-[current=page]:font-medium focus-visible:outline-2 focus-visible:outline-brand"
        >
          {title}
        </button>
      )}
      {editing ? null : (
        <button
          type="button"
          onClick={() => setMenu((m) => !m)}
          aria-label={`Options for ${title}`}
          aria-haspopup="menu"
          aria-expanded={menu}
          className={`absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-rule hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-brand pointer-coarse:opacity-100 ${menu || current ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
        >
          <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden="true">
            <circle cx="4.5" cy="10" r="1.5" />
            <circle cx="10" cy="10" r="1.5" />
            <circle cx="15.5" cy="10" r="1.5" />
          </svg>
        </button>
      )}
      {menu ? (
        <div role="menu" aria-label={`${title} options`} className="absolute right-0 top-full z-50 mt-1 w-44 rounded-xl border border-rule bg-raised p-1.5 shadow-[0_12px_32px_var(--shadow-deep)]">
          <button
            type="button"
            role="menuitem"
            autoFocus
            className={item}
            onClick={() => {
              setMenu(false)
              setDraft(title)
              setEditing(true)
            }}
          >
            Rename
          </button>
          {/* The destructive action sits apart from the safe one. */}
          <div className="my-1.5 border-t border-rule" role="separator" />
          <button
            type="button"
            role="menuitem"
            className={`${item} text-danger hover:bg-danger-soft`}
            onClick={() => {
              setMenu(false)
              if (confirm(`Delete “${title}”? Its chat, images and 3D models are deleted too. This cannot be undone.`)) onDelete()
            }}
          >
            Delete
          </button>
        </div>
      ) : null}
    </li>
  )
}

function Empty({ onNew }: { onNew: () => void }) {
  return (
    <div className="m-auto max-w-sm p-8 text-center">
      <h1 className="text-xl font-semibold">Start a dish</h1>
      <p className="mt-2 text-sm text-muted">Describe a dish or add a photo, and FUDDO makes an image of it to approve.</p>
      <button type="button" onClick={onNew} className="btn btn-primary btn-md mt-4">
        New dish
      </button>
    </div>
  )
}

function Chat({
  dish,
  onSend,
  onBuild,
  buildCost,
  progress,
  continuing,
  onUse,
  onShowModel,
}: {
  dish: Dish
  onSend: (text: string, photo: File | null) => Promise<string | null>
  onBuild: (version: Version) => void
  buildCost: number
  progress: Record<string, number>
  /** The number of an older version the next change builds on, or null when it builds on the newest. */
  continuing: number | null
  onUse: (version: Version) => void
  onShowModel: (version: Version) => void
}) {
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [dish.messages.length, busy])
  // The preview URL holds the photo in memory until it is let go.

  // A preview that was never sent is let go; a sent one stays, because its chat bubble still shows it.
  function dropPhoto() {
    if (photo) URL.revokeObjectURL(photo.url)
    setPhoto(null)
  }

  function attach(file: File | undefined) {
    setError(null)
    if (!file) return
    if (!PHOTO_TYPES.includes(file.type)) return setError('Add a JPEG, PNG or WebP photo.')
    if (file.size > PHOTO_MAX_BYTES) return setError('That photo is over 12 MB. Try a smaller one.')
    dropPhoto()
    setPhoto({ file, url: URL.createObjectURL(file) })
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    const words = text.trim()
    if ((!words && !photo) || busy) return
    setBusy(true)
    setError(null)
    const failed = await onSend(words, photo?.file ?? null)
    setBusy(false)
    // On failure the words and the photo stay, so the chef can send them again.
    if (failed) return setError(failed)
    setText('')
    dropPhoto()
  }

  return (
    <>
      <h1 className="hidden border-b border-rule px-6 py-4 text-base font-semibold lg:block">{dish.title}</h1>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6" aria-live="polite">
        {dish.messages.length === 0 ? (
          <div className="mx-auto max-w-md pt-10 sm:pt-20">
            <h2 className="text-2xl font-semibold tracking-tight">What are you plating?</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Name the components, or add a photo of a plate you have made. You get a dish image first, then a 3D model.
            </p>
            <p className="mt-8 text-xs text-muted">Start from one of these</p>
            <ul className="mt-3 flex flex-col items-start gap-2">
              {STARTERS.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => {
                      setText(s)
                      input.current?.focus()
                    }}
                    className="min-h-11 rounded-2xl rounded-bl-md border border-rule bg-raised px-4 py-2.5 text-left text-sm transition-colors pointer-fine:hover:border-brand pointer-fine:hover:text-brand-ink active:bg-sunken"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {dish.messages.map((m) =>
          m.sender === 'chef' ? (
            <div key={m.id} className="ml-auto w-fit max-w-[min(85%,65ch)] space-y-2 rounded-2xl bg-sunken px-4 py-3 text-sm">
              {m.photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.photo} alt="Photo you added" className="max-h-48 rounded-[4px] object-cover" />
              ) : null}
              {m.text ? <p>{m.text}</p> : null}
            </div>
          ) : (
            <div key={m.id} className="space-y-3 text-sm">
              <ChatText text={m.text} />
              {m.versionId ? <ImageCard version={dish.versions.find((v) => v.id === m.versionId)} onBuild={onBuild} buildCost={buildCost} progress={progress} onShowModel={onShowModel} onChange={() => {
                    onUse(m.versionId ? dish.versions.find((v) => v.id === m.versionId) ?? dish.versions[0] : dish.versions[0])
                    input.current?.focus()
                  }} /> : null}
            </div>
          ),
        )}
        {busy ? (
          <p className="text-sm text-muted" role="status">
            Working on it. A new dish image takes up to a minute.
          </p>
        ) : null}
        <div ref={end} />
      </div>

      <form onSubmit={send} className="border-t border-rule p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 sm:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {error ? (
          <p role="alert" className="mb-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {continuing ? (
          <p className="mb-2 text-xs text-muted">Your next change builds on V{continuing}, the version you are viewing.</p>
        ) : null}
        {photo ? (
          <div className="mb-2 flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt="Photo to send" className="h-14 w-14 rounded-md object-cover" />
            <button type="button" onClick={dropPhoto} className="link-brand text-sm">
              Remove photo
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-2 rounded-[14px] border border-rule-strong bg-raised p-1.5">
          <label className="btn btn-secondary btn-md min-h-11 shrink-0 cursor-pointer" title="Add a photo">
            <span aria-hidden="true">+</span>
            <span className="sr-only">Add a photo</span>
            <input type="file" accept={PHOTO_TYPES.join(',')} className="sr-only" onChange={(e) => { attach(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) send(e)
            }}
            rows={1}
            enterKeyHint="send"
            maxLength={4000}
            placeholder="Describe a dish or a change"
            aria-label="Describe a dish or a change"
            className="max-h-40 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-sm outline-none [field-sizing:content]"
          />
          <button type="submit" disabled={busy || (!text.trim() && !photo)} className="btn btn-primary btn-md shrink-0 disabled:opacity-50">
            Send
          </button>
        </div>
      </form>
    </>
  )
}

/** An AI reply with its paragraphs, lists and bold, built as elements so a reply can never inject markup. */
function ChatText({ text }: { text: string }) {
  const inline = (line: string) => boldRuns(line).map((r, i) => (r.bold ? <strong key={i} className="font-semibold">{r.text}</strong> : r.text))
  return (
    <div className="max-w-prose space-y-2 leading-relaxed">
      {chatBlocks(text).map((b, i) =>
        b.type === 'p' ? (
          <p key={i}>
            {b.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 ? <br /> : null}
                {inline(line)}
              </Fragment>
            ))}
          </p>
        ) : b.type === 'ul' ? (
          <ul key={i} className="list-disc space-y-1 pl-5 marker:text-muted">
            {b.items.map((item, j) => <li key={j}>{inline(item)}</li>)}
          </ul>
        ) : (
          <ol key={i} className="list-decimal space-y-1 pl-5 marker:text-muted">
            {b.items.map((item, j) => <li key={j}>{inline(item)}</li>)}
          </ol>
        ),
      )}
    </div>
  )
}

/** The dish image in the chat, with what can happen next. */
function ImageCard({
  version,
  onBuild,
  buildCost,
  progress,
  onShowModel,
  onChange,
}: {
  version: Version | undefined
  onBuild?: (v: Version) => void
  buildCost: number
  progress: Record<string, number>
  onShowModel: (v: Version) => void
  onChange: () => void
}) {
  if (!version) return null
  return (
    <div className="max-w-md space-y-3 rounded-xl border border-rule bg-raised p-3">
      {version.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={version.image} alt={`Dish image, version ${version.number}`} className="aspect-[4/3] w-full rounded-[4px] bg-sunken object-cover" />
      ) : null}
      {version.status === 'image_ready' ? (
        <>
          <p className="text-xs text-muted">Check the image before spending 3D credits.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onBuild?.(version)} className="btn btn-primary btn-sm">
              {buildLabel(buildCost)}
            </button>
            <button type="button" onClick={onChange} className="btn btn-secondary btn-sm">
              Change it
            </button>
          </div>
        </>
      ) : version.status === 'generating' ? (
        <p className="text-xs text-muted" role="status">
          {buildingText(progress[version.id])}
        </p>
      ) : version.status === 'failed' ? (
        <div className="space-y-2">
          <p className="text-xs text-danger" role="alert">
            {version.error ?? 'The 3D model could not be built.'}
          </p>
          <button type="button" onClick={() => onBuild?.(version)} className="btn btn-secondary btn-sm">
            Try again
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => onShowModel(version)} className="btn btn-secondary btn-sm">
          View the 3D model
        </button>
      )}
    </div>
  )
}

/** The build button says what it costs, so the chef decides before spending credits. Free samples just say the action. */
const buildLabel = (cost: number) => (cost > 0 ? `Build 3D model (${cost} credits)` : 'Build 3D model')

const versionState = (v: Version) =>
  v.approvedAt ? 'Approved' : v.status === 'ready' ? '3D ready' : v.status === 'generating' ? 'Building' : v.status === 'failed' ? 'Failed' : 'Image only'

function DishPanel({
  versions,
  version,
  onPick,
  onApprove,
  onDelete,
  onBuild,
  buildCost,
  onTransform,
  progress,
  buildError,
  saveState,
}: {
  versions: Version[]
  version: Version
  onPick: (v: Version) => void
  onApprove: (v: Version) => void
  onDelete: (v: Version) => void
  onBuild?: (v: Version) => void
  buildCost: number
  onTransform: (v: Version, t: Transform) => void
  progress?: number
  buildError?: string | null
  saveState: 'idle' | 'saving' | 'saved'
}) {
  const t = { ...DEFAULT_TRANSFORM, ...version.transform }
  const set = (change: Transform) => onTransform(version, { ...version.transform, ...change })
  const ready = version.status === 'ready'
  const edited = Object.keys(version.transform).length > 0

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 sm:p-6">
      {/* The versions of this dish, oldest first: the picture, the number and where it stands. */}
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Versions">
        {versions.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => onPick(v)}
            aria-pressed={v.id === version.id}
            className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-rule bg-raised p-1.5 pr-3 text-left hover:border-rule-strong active:bg-sunken aria-pressed:border-brand aria-pressed:shadow-[0_0_0_1px_var(--brand)] focus-visible:outline-2 focus-visible:outline-brand"
          >
            {v.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={v.image} alt="" className="size-10 rounded-sm bg-stage object-cover" />
            ) : (
              <span className="size-10 rounded-sm bg-stage" aria-hidden="true" />
            )}
            <span>
              <span className="block text-sm font-medium">V{v.number}</span>
              <span className={`block text-xs ${v.approvedAt ? 'text-approved' : v.status === 'failed' ? 'text-danger' : 'text-muted'}`}>{versionState(v)}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h2 className="text-base font-semibold">Version {version.number}</h2>
            <button
              type="button"
              onClick={() => onDelete(version)}
              aria-label={`Delete version ${version.number}`}
              title={`Delete version ${version.number}`}
              className="grid size-8 place-items-center rounded-md text-muted hover:bg-danger-soft hover:text-danger pointer-coarse:size-11 focus-visible:outline-2 focus-visible:outline-brand"
            >
              <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5 5.5l.8 10.1a1.5 1.5 0 0 0 1.5 1.4h5.4a1.5 1.5 0 0 0 1.5-1.4L15 5.5M8.5 9v5M11.5 9v5" />
              </svg>
            </button>
          </div>
          {version.changeNote ? <p className="text-sm">{version.changeNote}</p> : null}
          <p className="text-sm text-muted">
            {version.approvedAt ? 'Approved: consultants can see it.' : ready ? 'Ready for your approval.' : 'Build the 3D model to approve it.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onApprove(version)}
          disabled={!ready}
          className={`btn btn-md disabled:cursor-not-allowed disabled:opacity-40 ${version.approvedAt ? 'btn-secondary' : 'btn-approve'}`}
        >
          {version.approvedAt ? 'Withdraw approval' : `Approve V${version.number} for consultants`}
        </button>
      </div>

      <div className="relative aspect-square max-h-[64dvh] min-h-56 w-full overflow-hidden rounded-xl border border-rule bg-stage lg:aspect-auto lg:min-h-[360px] lg:flex-1">
        {ready && version.model ? (
          <>
            <DishViewer key={version.id} url={version.model} transform={version.transform} />
            <p className="pointer-events-none absolute bottom-3 left-4 text-xs text-muted">
              <span className="pointer-coarse:hidden">Drag to turn it, scroll to zoom</span>
              <span className="hidden pointer-coarse:inline">Drag to turn it, pinch to zoom</span>
            </p>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm">
            {version.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={version.image} alt={`Dish image, version ${version.number}`} className={`max-h-[60%] rounded-lg object-contain ${version.status === 'generating' ? 'opacity-50' : ''}`} />
            ) : null}
            {version.status === 'image_ready' ? (
              <>
                <p className="text-muted">Happy with the picture? Build the 3D model from it.</p>
                <button type="button" onClick={() => onBuild?.(version)} className="btn btn-primary btn-sm">
                  {buildLabel(buildCost)}
                </button>
              </>
            ) : version.status === 'generating' ? (
              <p role="status" className="text-muted">
                {buildingText(progress)}
              </p>
            ) : (
              <>
                <p role="alert" className="text-danger">
                  {version.error ?? 'The 3D model could not be built.'}
                </p>
                <button type="button" onClick={() => onBuild?.(version)} className="btn btn-secondary btn-sm">
                  Try again
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {buildError ? (
        <p role="alert" className="text-sm text-danger">
          {buildError}
        </p>
      ) : null}

      <fieldset className="grid gap-4 rounded-xl border border-rule bg-raised p-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3" disabled={!ready}>
        <legend className="sr-only">Adjust the dish</legend>
        <Slider label="Size" value={t.scale} min={0.5} max={1.5} step={0.05} show={(v) => `${Math.round(v * 100)}%`} onChange={(scale) => set({ scale })} />
        <Slider label="Turn" value={t.rotation} min={-180} max={180} step={5} show={(v) => `${v}°`} onChange={(rotation) => set({ rotation })} />
        <Slider label="Color shift" value={t.hue} min={-180} max={180} step={5} show={(v) => `${v}°`} onChange={(hue) => set({ hue })} />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-3 lg:col-span-1 xl:col-span-3">
          <button type="button" onClick={() => onTransform(version, {})} disabled={!edited} className="btn btn-secondary btn-sm disabled:opacity-50">
            Reset edits
          </button>
          <span className="text-xs text-muted" role="status">
            {!ready ? 'Adjustments unlock when the 3D model is ready.' : saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}
          </span>
          {ready && version.modelCostUsd != null ? <span className="ml-auto text-xs text-muted">3D model cost: ${version.modelCostUsd.toFixed(2)}</span> : null}
        </div>
      </fieldset>
    </div>
  )
}

const buildingText = (progress?: number) =>
  progress ? `Building the 3D model: ${progress}%. This takes about a minute.` : 'Building the 3D model. This takes about a minute.'

function Slider({
  label,
  value,
  min,
  max,
  step,
  show,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  show: (v: number) => string
  onChange: (v: number) => void
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="flex justify-between">
        {label}
        <span className="tabular-nums text-muted">{show(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--brand)]" />
    </label>
  )
}
