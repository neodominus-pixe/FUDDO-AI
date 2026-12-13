import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { BASE, PASSWORD, PNG, Session, resetSignupThrottle, signUp, uniqueEmail } from './helpers'

// End-to-end against a running app (E2E_BASE_URL, default http://localhost:3111) wired to a local Supabase.
// Everything goes through the real HTTP API with real cookies.

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
const service = () => createClient(SB_URL, SERVICE, { auth: { persistSession: false } })

let up = false
before(async () => {
  try {
    up = (await fetch(BASE + '/api/auth/me')).ok
  } catch {
    up = false
  }
})
const suite = (name: string, fn: () => void) => describe(name, { skip: process.env.E2E === '0' }, fn)

suite('authentication', () => {
  it('creates an account, sets an HttpOnly session cookie, and reports who is signed in', async () => {
    assert.ok(up, `the app must be running at ${BASE}`)
    await resetSignupThrottle()
    const s = new Session()
    const email = uniqueEmail()
    const res = await s.post('/api/auth/signup', { name: 'First Chef', email, password: PASSWORD })
    assert.equal(res.status, 201)
    assert.equal(res.data.user.email, email)
    assert.equal(res.data.user.role, 'chef')
    assert.ok(!JSON.stringify(res.data).includes(PASSWORD))

    const auth = s.lastSetCookie.filter((c) => c.startsWith('sb-'))
    assert.ok(auth.length > 0, 'a Supabase session cookie is set')
    for (const c of auth) {
      assert.match(c, /HttpOnly/i)
      assert.match(c, /SameSite=Lax/i)
      assert.doesNotMatch(c, /Max-Age=\d{4,}|Expires=/i, 'without "remember me" the cookie ends with the browser session')
    }

    const me = await s.get('/api/auth/me')
    assert.equal(me.data.user.email, email)
  })

  it('remembers the session for 30 days only when asked', async () => {
    await resetSignupThrottle()
    const s = new Session()
    const email = uniqueEmail()
    await s.post('/api/auth/signup', { name: 'Remembered', email, password: PASSWORD })
    const out = new Session()
    const res = await out.post('/api/auth/signin', { email, password: PASSWORD, remember: true })
    assert.equal(res.status, 200)
    const auth = out.lastSetCookie.filter((c) => c.startsWith('sb-'))
    assert.ok(auth.length > 0)
    for (const c of auth) assert.match(c, /Max-Age=2592000/i)
  })

  it('rejects weak passwords, bad emails and oversized input with clear errors', async () => {
    const s = new Session()
    const short = await s.post('/api/auth/signup', { name: 'X', email: uniqueEmail(), password: 'short' })
    assert.equal(short.status, 400)
    assert.match(short.data.error, /12/)
    assert.equal((await s.post('/api/auth/signup', { name: 'X', email: 'not-an-email', password: PASSWORD })).status, 400)
    assert.equal((await s.post('/api/auth/signup', { name: 'x'.repeat(101), email: uniqueEmail(), password: PASSWORD })).status, 400)
    assert.equal((await s.post('/api/auth/signup', { name: 'X', email: uniqueEmail(), password: 'p'.repeat(129) })).status, 400)
  })

  it('does not reveal whether an email is registered', async () => {
    const { email } = await signUp()
    await resetSignupThrottle()
    const dup = await new Session().post('/api/auth/signup', { name: 'Again', email, password: PASSWORD })
    assert.equal(dup.status, 409)
    assert.match(dup.data.error, /Unable to create this account/)
    const wrongPassword = await new Session().post('/api/auth/signin', { email, password: 'wrong-password-123' })
    const unknown = await new Session().post('/api/auth/signin', { email: uniqueEmail(), password: 'wrong-password-123' })
    assert.equal(wrongPassword.status, 401)
    assert.equal(unknown.status, 401)
    assert.equal(wrongPassword.data.error, unknown.data.error, 'identical message for both')
  })

  it('refuses state-changing requests without a matching Origin', async () => {
    const s = new Session()
    const noOrigin = await s.request('/api/auth/signin', { method: 'POST', json: { email: uniqueEmail(), password: 'x' }, origin: null })
    assert.equal(noOrigin.status, 403)
    const foreign = await s.post('/api/auth/signin', { email: uniqueEmail(), password: 'x' }, { origin: 'https://evil.example' })
    assert.equal(foreign.status, 403)
  })

  it('locks out only the guesser, not the account’s owner on another connection', async () => {
    const { email } = await signUp()
    await resetSignupThrottle()
    const attacker = new Session()
    let last = 0
    for (let i = 0; i < 9; i++) last = (await attacker.post('/api/auth/signin', { email, password: `wrong-guess-${i}-xxxxx` })).status
    assert.equal(last, 429, 'the eighth failure from one address on one account is throttled')
    const retry = await attacker.post('/api/auth/signin', { email, password: PASSWORD })
    assert.equal(retry.status, 429)
    assert.ok(retry.headers.get('retry-after'))
    // Other accounts are untouched by this address's failures on this one...
    const { email: other } = await signUp()
    assert.equal((await new Session().post('/api/auth/signin', { email: other, password: PASSWORD })).status, 200)
  })

  it('caps sign-ups per address', async () => {
    await resetSignupThrottle()
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) statuses.push((await new Session().post('/api/auth/signup', { name: 'Burst', email: uniqueEmail(), password: PASSWORD })).status)
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(201))
    assert.equal(statuses[10], 429)
    await resetSignupThrottle()
  })

  it('signs out for real: the old cookie stops working', async () => {
    const { s } = await signUp()
    const stolen = new Map(s.cookies)
    assert.equal((await s.post('/api/auth/signout', {})).status, 200)
    assert.equal((await s.get('/api/auth/me')).data.user, null)
    const replay = new Session()
    replay.cookies = stolen
    assert.equal((await replay.get('/api/auth/me')).data.user, null, 'a copied session cookie is dead after sign-out')
  })

  it('guards the signed-in pages and the APIs', async () => {
    const anon = new Session()
    for (const path of ['/studio', '/admin']) {
      const res = await anon.get(path)
      assert.ok([302, 303, 307, 308].includes(res.status), `${path} redirects`)
      assert.match(res.headers.get('location') ?? '', /\/auth\?next=/)
    }
    assert.equal((await anon.get('/api/chef/dishes')).status, 401)
    assert.equal((await anon.post('/api/chef/chat', {})).status, 401)
    assert.equal((await anon.post('/api/library/picks', {})).status, 401)
  })
})

const MAIL = process.env.E2E_MAIL_URL ?? 'http://127.0.0.1:44324'

/** The newest message sent to an address, from the local mail catcher (Mailpit). */
async function waitForMail(to: string, timeoutMs = 10_000): Promise<{ text: string; html: string } | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const list = (await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()) as { messages?: Array<{ ID: string }> }
    const id = list.messages?.[0]?.ID
    if (id) {
      const m = (await (await fetch(`${MAIL}/api/v1/message/${id}`)).json()) as { Text: string; HTML: string }
      return { text: m.Text, html: m.HTML }
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  return null
}
const mailCount = async (to: string) =>
  ((await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()) as { messages?: unknown[] }).messages?.length ?? 0

suite('password recovery', () => {
  it('lets someone who forgot their password choose a new one, and revokes every other session', async () => {
    const { s: original, email } = await signUp('Forgetful Chef')
    const browser = new Session() // a fresh browser: the one that asks for the link is the one that uses it

    const asked = await browser.post('/api/auth/forgot', { email })
    assert.equal(asked.status, 200)
    assert.match(asked.data.message, /If that address has an account/)

    const mail = await waitForMail(email)
    assert.ok(mail, 'a reset email arrived')
    const link = mail.text.match(/https?:\/\/\S+\/auth\/v1\/verify\S+/)?.[0]?.replace(/[)>\].,]+$/, '')
    assert.ok(link, 'the email contains a reset link')

    // The link goes through Supabase, which redirects to our confirm route with a one-time code.
    const verified = await browser.request(link)
    const location = verified.headers.get('location') ?? ''
    assert.match(location, /\/auth\/confirm\?code=/)
    const confirmPath = location.replace(/^https?:\/\/[^/]+/, '')

    const confirmed = await browser.get(confirmPath)
    assert.ok([302, 303, 307].includes(confirmed.status))
    assert.match(confirmed.headers.get('location') ?? '', /\/auth\/reset$/)
    assert.match((await browser.get('/auth/reset')).text, /Choose a new password/)

    // A weak replacement is refused; a good one is accepted.
    assert.equal((await browser.post('/api/auth/reset', { password: 'short' })).status, 400)
    const NEW = 'a-completely-new-password-77'
    assert.equal((await browser.post('/api/auth/reset', { password: NEW })).status, 200)

    assert.equal((await new Session().post('/api/auth/signin', { email, password: PASSWORD })).status, 401, 'old password no longer works')
    assert.equal((await new Session().post('/api/auth/signin', { email, password: NEW })).status, 200, 'new password works')
    assert.equal((await original.get('/api/auth/me')).data.user, null, 'the session from before the reset was ended')
    assert.equal((await browser.get('/api/auth/me')).data.user.email, email, 'this browser stays signed in')

    // The link is single use.
    const replay = await new Session().get(confirmPath)
    assert.match(replay.headers.get('location') ?? '', /\/auth\?mode=forgot&error=link/)
  })

  it('does not reveal which addresses have accounts, and only sends a few emails per address', async () => {
    const { email } = await signUp('Real Account')
    const stranger = uniqueEmail()
    const a = await new Session().post('/api/auth/forgot', { email })
    const b = await new Session().post('/api/auth/forgot', { email: stranger })
    assert.equal(a.status, 200)
    assert.equal(b.status, 200)
    assert.deepEqual(a.data, b.data, 'identical answer whether or not the account exists')
    assert.ok(await waitForMail(email))
    await new Promise((r) => setTimeout(r, 800))
    assert.equal(await mailCount(stranger), 0, 'nothing is sent to an unknown address')

    for (let i = 0; i < 4; i++) await new Session().post('/api/auth/forgot', { email })
    await new Promise((r) => setTimeout(r, 1500))
    assert.ok((await mailCount(email)) <= 3, 'a mailbox cannot be flooded through this form')
    assert.equal((await new Session().post('/api/auth/forgot', { email: 'not-an-email' })).status, 200, 'even nonsense gets the same answer')
  })

  it('refuses a reset without a valid link, and junk codes', async () => {
    await resetSignupThrottle()
    const s = new Session()
    assert.equal((await s.post('/api/auth/reset', { password: 'a-perfectly-fine-password-1' })).status, 401)
    const noCode = await s.get('/auth/confirm')
    assert.match(noCode.headers.get('location') ?? '', /error=link/)
    const junk = await s.get('/auth/confirm?code=not-a-real-code')
    assert.match(junk.headers.get('location') ?? '', /error=link/)
    const page = await s.get('/auth/reset')
    assert.match(page.headers.get('location') ?? '', /\/auth\?mode=forgot/)
  })
})

suite('administration', () => {
  it('is closed to regular users and open to administrators', async () => {
    const user = await signUp('Plain User')
    assert.equal((await user.s.get('/api/admin')).status, 403)
    assert.equal((await user.s.post('/api/admin', { action: 'settings', registrationOpen: false })).status, 403)

    const admin = await signUp('The Admin')
    await service().from('profiles').update({ role: 'admin' }).eq('id', admin.id)
    // Their existing session picks up the new role: it is read from the database, not from the token.
    const overview = await admin.s.get('/api/admin')
    assert.equal(overview.status, 200)
    assert.ok(overview.data.users.some((u: { id: string }) => u.id === admin.id))
    assert.equal(overview.data.imageProvider, 'mock')
    assert.equal(overview.data.registrationOpen, true)
  })

  it('creates, edits, suspends and unlocks accounts, and audits each step', async () => {
    const admin = await signUp('Ops Admin')
    await service().from('profiles').update({ role: 'admin' }).eq('id', admin.id)

    const email = uniqueEmail()
    const create = await admin.s.post('/api/admin', { action: 'createUser', name: 'Made By Admin', email, role: 'chef', password: PASSWORD })
    assert.equal(create.status, 200, create.text)
    const login = new Session()
    const signedIn = await login.post('/api/auth/signin', { email, password: PASSWORD })
    assert.equal(signedIn.status, 200)
    const targetId = signedIn.data.user.id as string

    assert.equal((await admin.s.post('/api/admin', { action: 'createUser', name: 'Dup', email, role: 'chef', password: PASSWORD })).status, 409)
    assert.equal((await admin.s.post('/api/admin', { action: 'createUser', name: 'Weak', email: uniqueEmail(), role: 'chef', password: 'short' })).status, 400)

    // Suspending signs them out at once and blocks new sign-ins.
    const suspend = await admin.s.post('/api/admin', { action: 'updateUser', id: targetId, name: 'Made By Admin', email, role: 'chef', disabled: true })
    assert.equal(suspend.status, 200, suspend.text)
    assert.equal((await login.get('/api/auth/me')).data.user, null)
    assert.equal((await new Session().post('/api/auth/signin', { email, password: PASSWORD })).status, 401)

    // Reactivating and changing the password lets the new one in and the old one out.
    await admin.s.post('/api/admin', { action: 'updateUser', id: targetId, name: 'Made By Admin', email, role: 'chef', disabled: false })
    assert.equal((await admin.s.post('/api/admin', { action: 'setPassword', id: targetId, password: 'a-brand-new-password-1' })).status, 200)
    assert.equal((await new Session().post('/api/auth/signin', { email, password: PASSWORD })).status, 401)
    assert.equal((await new Session().post('/api/auth/signin', { email, password: 'a-brand-new-password-1' })).status, 200)

    // Guard rails.
    assert.equal((await admin.s.post('/api/admin', { action: 'updateUser', id: admin.id, name: 'Ops Admin', email: admin.email, role: 'chef', disabled: false })).status, 400)
    assert.equal((await admin.s.post('/api/admin', { action: 'unlockUser', id: targetId })).status, 200)
    assert.equal((await admin.s.post('/api/admin', { action: 'bogus' })).status, 400)

    const events = (await admin.s.get('/api/admin')).data.events.map((e: { action: string }) => e.action)
    for (const wanted of ['Created account', 'Updated account', 'Cleared sign-in attempt limit']) assert.ok(events.includes(wanted), `audit has "${wanted}"`)
    assert.ok(!JSON.stringify(events).includes('a-brand-new-password'), 'passwords never reach the audit log')
  })

  it('closes and reopens registration for everyone but administrators', async () => {
    const admin = await signUp('Gatekeeper')
    await service().from('profiles').update({ role: 'admin' }).eq('id', admin.id)
    try {
      assert.equal((await admin.s.post('/api/admin', { action: 'settings', registrationOpen: false })).status, 200)
      await resetSignupThrottle()
      const blocked = await new Session().post('/api/auth/signup', { name: 'Late', email: uniqueEmail(), password: PASSWORD })
      assert.equal(blocked.status, 403)
      assert.match(blocked.data.error, /closed/i)
      const viaAdmin = await admin.s.post('/api/admin', { action: 'createUser', name: 'Invited', email: uniqueEmail(), role: 'chef', password: PASSWORD })
      assert.equal(viaAdmin.status, 200, 'an administrator can still add people')
    } finally {
      await admin.s.post('/api/admin', { action: 'settings', registrationOpen: true })
    }
    await resetSignupThrottle()
    assert.equal((await new Session().post('/api/auth/signup', { name: 'On Time', email: uniqueEmail(), password: PASSWORD })).status, 201)
  })

})

suite('response hardening', () => {
  it('sends security headers and never caches API answers', async () => {
    const res = await fetch(BASE + '/api/auth/me')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.ok(res.headers.get('referrer-policy'))
    assert.equal(res.headers.get('x-powered-by'), null)
    assert.match(res.headers.get('cache-control') ?? '', /no-store/)
  })

  it('sends the content security policy with pages as well as API answers', async () => {
    for (const path of ['/', '/api/auth/me']) {
      const csp = (await fetch(BASE + path)).headers.get('content-security-policy') ?? ''
      assert.match(csp, /frame-ancestors 'none'/, path)
      assert.match(csp, /object-src 'none'/, path)
    }
  })

  it('shows a real page, with a 404 status, for an address that does not exist', async () => {
    const res = await fetch(BASE + '/no-such-page')
    assert.equal(res.status, 404)
    assert.match(await res.text(), /isn’t on the menu/)
  })

  it('slows down one chef who floods a route, without touching anyone else', async () => {
    const { s } = await signUp()
    // A chat message with nothing in it is refused cheaply, but each one still counts toward the limit.
    const answers = await Promise.all(Array.from({ length: 25 }, () => s.request('/api/chef/chat', { method: 'POST', body: new FormData() })))
    const limited = answers.find((r) => r.status === 429)
    assert.ok(limited, 'the 21st message in a minute is refused')
    assert.equal(limited.headers.get('retry-after'), '60')

    const { s: other } = await signUp()
    assert.notEqual((await other.request('/api/chef/chat', { method: 'POST', body: new FormData() })).status, 429)
  })

  it('answers malformed JSON with a clean 400, not a stack trace', async () => {
    const s = new Session()
    const res = await s.request('/api/auth/signin', { method: 'POST', body: '{"email": ', headers: { 'content-type': 'application/json' }, origin: BASE })
    assert.equal(res.status, 400)
    assert.ok(!/at .*\.ts|node_modules/.test(res.text))
  })
})

suite('chef studio page', () => {
  it('sends visitors to sign in, consultants to the library, and opens for chefs', async () => {
    const visitor = await new Session().get('/studio')
    assert.equal(visitor.status, 307)
    assert.match(visitor.headers.get('location') ?? '', /\/auth\?next=(%2F|\/)studio$/)

    const { s: chef } = await signUp('Studio Chef')
    const page = await chef.get('/studio')
    assert.equal(page.status, 200)
    assert.match(page.text, /New dish/)

    const { s: consultant, id } = await signUp('Studio Consultant')
    assert.equal((await service().from('profiles').update({ role: 'consultant' }).eq('id', id)).error, null)
    const away = await consultant.get('/studio')
    assert.equal(away.status, 307)
    assert.equal(new URL(away.headers.get('location') ?? '', BASE).pathname, '/library')

    const { s: admin, id: adminId } = await signUp('Studio Admin')
    assert.equal((await service().from('profiles').update({ role: 'admin' }).eq('id', adminId)).error, null)
    const adminPage = await admin.get('/studio')
    assert.equal(adminPage.status, 200, 'an administrator can use the studio')
    assert.match(adminPage.text, /Admin panel/)
    const adminForm = new FormData()
    adminForm.set('text', 'An administrator’s own dish')
    const made = await admin.request('/api/chef/chat', { method: 'POST', body: adminForm })
    assert.equal(made.status, 200, made.text)
    const adminList = (await admin.get('/api/chef/dishes')).data.dishes
    assert.deepEqual(adminList.map((d: { title: string }) => d.title), ['An administrator’s own dish'], 'the admin’s studio lists only their own dishes, not every chef’s')

    const old = await chef.get('/chef')
    assert.equal(new URL(old.headers.get('location') ?? '', BASE).pathname, '/studio', 'the old /chef address still works')
  })
})

suite('chef studio chat', () => {
  const say = (s: Session, text: string, extra: { dishId?: string; photo?: Blob } = {}) => {
    const form = new FormData()
    form.set('text', text)
    if (extra.dishId) form.set('dishId', extra.dishId)
    if (extra.photo) form.set('photo', extra.photo, 'photo.png')
    return s.request('/api/chef/chat', { method: 'POST', body: form })
  }

  it('turns a dish into an image, and "add more cheese" into a second version ready for approval', async () => {
    const { s } = await signUp('Burger Chef')
    const first = await say(s, 'A beef burger with cheddar and lettuce')
    assert.equal(first.status, 200, first.text)
    const dish = first.data.dish
    assert.equal(dish.title, 'A beef burger with cheddar and lettuce')
    assert.equal(dish.versions.length, 1)
    assert.equal(dish.versions[0].status, 'image_ready')
    assert.equal((await fetch(dish.versions[0].image)).status, 200, 'the image is readable through its signed link')
    assert.equal(dish.messages.at(-1).sender, 'assistant')
    assert.equal(dish.messages.at(-1).versionId, dish.versions[0].id)

    const more = await say(s, 'Add more cheese', { dishId: dish.id })
    assert.equal(more.status, 200, more.text)
    const v2 = more.data.dish.versions[1]
    assert.equal(more.data.dish.id, dish.id, 'a change stays on the same dish')
    assert.deepEqual([v2.number, v2.parentId, v2.status, v2.prompt], [2, dish.versions[0].id, 'image_ready', 'Add more cheese'])
    assert.equal(more.data.dish.messages.at(-1).versionId, v2.id)

    const asked = await say(s, 'Which wine goes with it?', { dishId: dish.id })
    assert.equal(asked.data.dish.versions.length, 2, 'a question makes no image')

    const listed = await s.get('/api/chef/dishes')
    assert.ok(listed.data.dishes.some((d: { id: string }) => d.id === dish.id))
  })

  it('keeps a photo with the message, and refuses anything that is not a photo', async () => {
    const { s } = await signUp('Photo Chef')
    const withPhoto = await say(s, '', { photo: new Blob([PNG], { type: 'image/png' }) })
    assert.equal(withPhoto.status, 200, withPhoto.text)
    assert.equal(withPhoto.data.dish.title, 'Dish from a photo')
    assert.equal((await fetch(withPhoto.data.dish.messages[0].photo)).status, 200)

    const fake = await say(s, 'this', { photo: new Blob(['<script>alert(1)</script>'], { type: 'image/png' }) })
    assert.equal(fake.status, 415)
    assert.equal((await say(s, '')).status, 400, 'an empty message')
  })

  it('is for signed-in chefs, and each chef sees only their own dishes', async () => {
    assert.equal((await say(new Session(), 'A burger')).status, 401)
    const { s: consultant, id } = await signUp('Chat Consultant')
    await service().from('profiles').update({ role: 'consultant' }).eq('id', id)
    assert.equal((await say(consultant, 'A burger')).status, 403)

    const { s: a } = await signUp('Chef A')
    const { s: b } = await signUp('Chef B')
    const dish = (await say(a, 'A tart')).data.dish
    assert.equal((await b.get(`/api/chef/dishes/${dish.id}`)).status, 404)
    assert.equal((await say(b, 'Add cream', { dishId: dish.id })).status, 404, 'nor write into it')
  })

  it('renames and deletes only the chef’s own dishes, and deleting removes the dish’s files', async () => {
    const { s: a, id: aId } = await signUp('Tidy Chef A')
    const { s: b } = await signUp('Tidy Chef B')
    const dish = (await say(a, 'A plum tart')).data.dish
    assert.equal((await b.patch(`/api/chef/dishes/${dish.id}`, { title: 'Mine now' })).status, 404, 'another chef cannot rename it')
    assert.equal((await b.request(`/api/chef/dishes/${dish.id}`, { method: 'DELETE' })).status, 404, 'nor delete it')

    const renamed = await a.patch(`/api/chef/dishes/${dish.id}`, { title: '  Plum tart, almond cream  ' })
    assert.equal(renamed.status, 200)
    assert.equal(renamed.data.title, 'Plum tart, almond cream')
    assert.equal((await a.patch(`/api/chef/dishes/${dish.id}`, { title: '   ' })).status, 400, 'a blank name is refused')

    const folder = `${aId}/${dish.id}`
    assert.ok(((await service().storage.from('images').list(folder)).data ?? []).length > 0, 'the dish image is stored')
    assert.equal((await a.request(`/api/chef/dishes/${dish.id}`, { method: 'DELETE' })).status, 200)
    assert.equal((await a.get(`/api/chef/dishes/${dish.id}`)).status, 404, 'the dish is gone')
    assert.equal(((await service().storage.from('images').list(folder)).data ?? []).length, 0, 'and so is its image')
  })
})

suite('the studio brain (free samples)', () => {
  const say = (s: Session, text: string, extra: { dishId?: string; versionId?: string } = {}) => {
    const form = new FormData()
    form.set('text', text)
    if (extra.dishId) form.set('dishId', extra.dishId)
    if (extra.versionId) form.set('versionId', extra.versionId)
    return s.request('/api/chef/chat', { method: 'POST', body: form })
  }

  it('keeps the dish as an ingredient list, and "Remove tomato" makes a version without it that says so', async () => {
    const { s } = await signUp('Layer Chef')
    const first = await say(s, 'A classic cheeseburger')
    assert.equal(first.status, 200, first.text)
    const v1 = first.data.dish.versions[0]
    assert.ok(v1.ingredients.includes('Tomato'), 'the sample burger has a tomato')
    assert.equal(v1.changeNote, null, 'a new dish has no change note')
    assert.equal(v1.provider, 'mock')

    const second = await say(s, 'Remove tomato', { dishId: first.data.dish.id, versionId: v1.id })
    assert.equal(second.status, 200, second.text)
    const v2 = second.data.dish.versions.find((v: { number: number }) => v.number === 2)
    assert.ok(!v2.ingredients.some((i: string) => /tomato/i.test(i)), 'no tomato in version 2')
    assert.equal(v2.ingredients.length, v1.ingredients.length - 1, 'everything else stays')
    assert.equal(v2.changeNote, 'Removed tomato')
    assert.equal(v2.parentId, v1.id)
  })

  it('deletes any version with its files, keeps the others’ numbers, and keeps the dish', async () => {
    const { s, id: chefId } = await signUp('Pruning Chef')
    const { s: other } = await signUp('Other Chef')
    const first = await say(s, 'A classic cheeseburger')
    const dishId = first.data.dish.id
    const v1 = first.data.dish.versions[0]
    const v2 = (await say(s, 'Add a fried egg', { dishId, versionId: v1.id })).data.dish.versions.find((v: { number: number }) => v.number === 2)
    const { data: row } = await service().from('versions').select('image_path').eq('id', v1.id).single()

    assert.equal((await other.request(`/api/chef/versions/${v1.id}`, { method: 'DELETE' })).status, 404, 'another chef cannot delete it')
    const gone = await s.request(`/api/chef/versions/${v1.id}`, { method: 'DELETE' })
    assert.equal(gone.status, 200, gone.text)
    assert.deepEqual(gone.data.dish.versions.map((v: { number: number }) => v.number), [2], 'version 2 keeps its number')
    assert.equal(gone.data.dish.versions[0].parentId, null, 'and simply no longer has a parent')
    assert.equal(((await service().storage.from('images').list(`${chefId}/${dishId}`)).data ?? []).some((f) => row?.image_path?.endsWith(f.name)), false, 'the image file is gone')

    assert.equal((await s.request(`/api/chef/versions/${v2.id}`, { method: 'DELETE' })).status, 200)
    const dish = await s.get(`/api/chef/dishes/${dishId}`)
    assert.equal(dish.status, 200, 'the dish stays after its last version')
    assert.equal(dish.data.dish.versions.length, 0)
    assert.ok(dish.data.dish.messages.length >= 4, 'with its chat')
  })

  it('charges no credits for free samples', async () => {
    const { s, id } = await signUp('Sample Chef')
    assert.equal((await say(s, 'A beef burger')).status, 200, 'a chef with no credits can still use the samples')
    assert.equal(((await service().from('credit_entries').select('id').eq('account_id', id)).data ?? []).length, 0)
  })
})

suite('settings: AI', () => {
  it('shows which AIs are set up and saves the chef’s pick', async () => {
    const { s } = await signUp('Choosy Chef')
    const before = await s.get('/api/account')
    assert.equal(before.data.ai.provider, null)
    assert.deepEqual(before.data.ai.providers.map((p: { id: string }) => p.id), ['claude', 'openai', 'gemini'])
    const saved = await s.patch('/api/account', { aiProvider: 'gemini' })
    assert.equal(saved.status, 200, saved.text)
    assert.equal((await s.get('/api/account')).data.ai.provider, 'gemini')
    assert.equal((await s.patch('/api/account', { aiProvider: 'skynet' })).status, 400)
  })
})

suite('administration: credits', () => {
  it('lets only an administrator grant credits, records who did, and shows the balance', async () => {
    const chef = await signUp('Credit Chef')
    assert.equal((await chef.s.post('/api/admin', { action: 'grantCredits', id: chef.id, amount: 50, note: 'self' })).status, 403)

    const admin = await signUp('Credit Admin')
    await service().from('profiles').update({ role: 'admin' }).eq('id', admin.id)
    const granted = await admin.s.post('/api/admin', { action: 'grantCredits', id: chef.id, amount: 50, note: 'Launch credits' })
    assert.equal(granted.status, 200, granted.text)
    assert.equal((await admin.s.post('/api/admin', { action: 'grantCredits', id: chef.id, amount: 0, note: '' })).status, 400)

    const overview = await admin.s.get('/api/admin')
    assert.equal(overview.data.balances[chef.id], 50)
    const { data: entry } = await service().from('credit_entries').select('kind, amount, reason, created_by').eq('account_id', chef.id).single()
    assert.deepEqual(entry, { kind: 'grant', amount: 50, reason: 'Launch credits', created_by: admin.id })
  })
})

suite('chef studio 3D builds', () => {
  it('builds a model from an approved image once, however often it is clicked, and stores it', async () => {
    const { s } = await signUp('Build Chef')
    const form = new FormData()
    form.set('text', 'A beef burger')
    const dish = (await s.request('/api/chef/chat', { method: 'POST', body: form })).data.dish
    const v = dish.versions[0]

    const clicks = await Promise.all([s.post(`/api/chef/versions/${v.id}/build`, {}), s.post(`/api/chef/versions/${v.id}/build`, {})])
    assert.deepEqual(clicks.map((c) => c.status), [200, 200])
    const { data: row } = await service().from('versions').select('status, tripo_task_id').eq('id', v.id).single()
    assert.equal(row?.status, 'generating')
    assert.ok(row?.tripo_task_id, 'one task was started')

    let polled = await s.get(`/api/chef/versions/${v.id}`)
    for (let i = 0; i < 10 && polled.data.dish.versions[0].status === 'generating'; i++) polled = await s.get(`/api/chef/versions/${v.id}`)
    const built = polled.data.dish.versions[0]
    assert.equal(built.status, 'ready')
    assert.equal(built.modelCostUsd, 0)
    const glb = await fetch(built.model)
    assert.equal(glb.status, 200)
    assert.equal(Buffer.from(await glb.arrayBuffer()).subarray(0, 4).toString(), 'glTF', 'the stored file is a real GLB')

    const again = await s.post(`/api/chef/versions/${v.id}/build`, {})
    assert.equal(again.data.dish.versions[0].status, 'ready', 'a finished model is not rebuilt')
  })

  it('saves whole-dish edits on the version, keeps them after a reload, and clears them on reset', async () => {
    const { s } = await signUp('Edit Chef')
    const form = new FormData()
    form.set('text', 'A pizza')
    const dish = (await s.request('/api/chef/chat', { method: 'POST', body: form })).data.dish
    const v = dish.versions[0]
    const patch = (transform: unknown) => s.request(`/api/chef/versions/${v.id}`, { method: 'PATCH', json: { transform } })
    const saved = async () => (await s.get(`/api/chef/dishes/${dish.id}`)).data.dish.versions[0].transform

    const edits = { scale: 1.2, rotation: 45, hue: -30 }
    assert.equal((await patch(edits)).status, 200)
    assert.deepEqual(await saved(), edits)
    assert.equal((await patch({ scale: 9 })).status, 400, 'out of range')
    assert.equal((await patch({ colour: 1 })).status, 400, 'unknown field')
    assert.deepEqual(await saved(), edits, 'a refused edit changes nothing')
    assert.equal((await patch({})).status, 200, 'reset')
    assert.deepEqual(await saved(), {})
    const { s: other } = await signUp('Other Edit Chef')
    assert.equal((await other.request(`/api/chef/versions/${v.id}`, { method: 'PATCH', json: { transform: edits } })).status, 404)
  })

  it('lets only the chef who owns the dish build or follow it', async () => {
    const { s: owner } = await signUp('Owner Chef')
    const form = new FormData()
    form.set('text', 'A tart')
    const v = (await owner.request('/api/chef/chat', { method: 'POST', body: form })).data.dish.versions[0]
    const { s: other } = await signUp('Other Chef')
    assert.equal((await other.post(`/api/chef/versions/${v.id}/build`, {})).status, 404)
    assert.equal((await other.get(`/api/chef/versions/${v.id}`)).status, 404)
    assert.equal((await new Session().post(`/api/chef/versions/${v.id}/build`, {})).status, 401)
  })
})

suite('chef studio approval and library', () => {
  const chat = (s: Session, text: string, extra: { dishId?: string; versionId?: string } = {}) => {
    const form = new FormData()
    form.set('text', text)
    if (extra.dishId) form.set('dishId', extra.dishId)
    if (extra.versionId) form.set('versionId', extra.versionId)
    return s.request('/api/chef/chat', { method: 'POST', body: form })
  }
  const build = async (s: Session, versionId: string) => {
    await s.post(`/api/chef/versions/${versionId}/build`, {})
    let r = await s.get(`/api/chef/versions/${versionId}`)
    for (let i = 0; i < 10 && r.data.dish.versions.find((v: { id: string }) => v.id === versionId).status === 'generating'; i++) r = await s.get(`/api/chef/versions/${versionId}`)
    return r.data.dish
  }
  const consultant = async () => {
    const { s, id } = await signUp('Library Consultant')
    await service().from('profiles').update({ role: 'consultant' }).eq('id', id)
    return s
  }

  it('continues a change from any version, numbering it after the newest', async () => {
    const { s } = await signUp('Branch Chef')
    const dish = (await chat(s, 'A beef burger')).data.dish
    const v1 = dish.versions[0]
    assert.equal((await chat(s, 'Add more cheese', { dishId: dish.id })).data.dish.versions.length, 2)
    const third = (await chat(s, 'Add more tomato', { dishId: dish.id, versionId: v1.id })).data.dish.versions
    assert.equal(third.length, 3)
    assert.equal(third[2].number, 3)
    assert.equal(third[2].parentId, v1.id, 'built on V1, not on V2')
  })

  it('saves approval, refuses it before the 3D model exists, and shows approved dishes only to consultants', async () => {
    const { s } = await signUp('Approving Chef')
    const approved = (await chat(s, 'An approved tart')).data.dish
    const waiting = (await chat(s, 'A waiting soup')).data.dish
    const patch = (id: string, approved: boolean) => s.patch(`/api/chef/versions/${id}`, { approved })

    assert.equal((await patch(approved.versions[0].id, true)).status, 409, 'no model yet')
    await build(s, approved.versions[0].id)
    const done = await patch(approved.versions[0].id, true)
    assert.equal(done.status, 200)
    assert.ok(done.data.approvedAt)
    assert.ok((await s.get(`/api/chef/dishes/${approved.id}`)).data.dish.versions[0].approvedAt, 'still approved after a reload')

    const c = await consultant()
    const page = await c.get('/library')
    assert.equal(page.status, 200)
    assert.ok(page.text.includes('An approved tart'), 'the approved dish is listed')
    assert.ok(!page.text.includes('A waiting soup'), 'an unapproved dish is not')
    assert.equal((await c.get('/studio')).status, 307, 'a consultant is sent to the library')

    const pick = (m: 'post' | 'delete', versionId: string) => (m === 'post' ? c.post('/api/library/picks', { versionId }) : c.request('/api/library/picks', { method: 'DELETE', json: { versionId } }))
    assert.equal((await pick('post', approved.versions[0].id)).status, 200)
    assert.equal((await pick('post', approved.versions[0].id)).status, 200, 'picking twice is fine')
    assert.equal((await pick('post', waiting.versions[0].id)).status, 404, 'an unapproved dish cannot be picked')
    assert.equal((await pick('delete', approved.versions[0].id)).status, 200)
    assert.equal((await s.post('/api/library/picks', { versionId: approved.versions[0].id })).status, 403, 'a chef cannot pick')

    assert.equal((await patch(approved.versions[0].id, false)).status, 200)
    assert.ok(!(await c.get('/library')).text.includes('An approved tart'), 'taking approval back removes it from the library')
  })
})

suite('chef studio launch checks', () => {
  const send = (s: Session, text: string, photo?: Blob) => {
    const form = new FormData()
    form.set('text', text)
    if (photo) form.set('photo', photo, 'photo.png')
    return s.request('/api/chef/chat', { method: 'POST', body: form })
  }

  it('accepts a photo alone, a photo with words, and refuses an empty message', async () => {
    const { s } = await signUp('Input Chef')
    const photo = new Blob([PNG], { type: 'image/png' })
    const only = await send(s, '', photo)
    assert.equal(only.status, 200, only.text)
    assert.equal(only.data.dish.versions.length, 1)
    assert.ok(only.data.dish.messages[0].photo, 'the photo is kept on the chef’s message')
    const both = await send(s, 'A plated dish like this one', photo)
    assert.equal(both.status, 200, both.text)
    assert.equal(both.data.dish.versions.length, 1)
    assert.equal((await send(s, '   ')).status, 400, 'nothing to make a dish from')
  })

  it('gives a burger its own picture and its own 3D model, not the default plate', async () => {
    const { s } = await signUp('Burger Chef')
    const dish = (await send(s, 'A classic cheeseburger')).data.dish
    const v = dish.versions[0]
    const image = Buffer.from(await (await fetch(v.image)).arrayBuffer())
    assert.equal(image.subarray(8, 12).toString(), 'WEBP', 'the burger photo, not the default plate')

    await s.post(`/api/chef/versions/${v.id}/build`, {})
    let polled = await s.get(`/api/chef/versions/${v.id}`)
    for (let i = 0; i < 10 && polled.data.dish.versions[0].status === 'generating'; i++) polled = await s.get(`/api/chef/versions/${v.id}`)
    const glb = Buffer.from(await (await fetch(polled.data.dish.versions[0].model)).arrayBuffer())
    assert.ok(glb.includes('Sesame_Seeds'), 'the burger model built in Blender')
  })

  it('never sends a secret key, or the server’s internal ids, to the browser', async () => {
    const { s } = await signUp('Secrets Chef')
    const dish = (await send(s, 'A secret-free soup')).data.dish
    const page = await s.get('/studio')
    const scripts = [...new Set([...page.text.matchAll(/\/_next\/static\/[^"'\ ]+\.js/g)].map((m) => m[0]))]
    assert.ok(scripts.length > 0, 'found the page’s scripts')
    const code = [page.text, ...(await Promise.all(scripts.map(async (u) => (await fetch(BASE + u)).text())))].join('\n')
    const secrets = [process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.OPENAI_API_KEY, process.env.TRIPO_API_KEY].filter((v): v is string => Boolean(v))
    for (const name of ['OPENAI_API_KEY', 'TRIPO_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) assert.ok(!code.includes(name), `${name} is not in the browser code`)
    for (const value of secrets) assert.ok(!code.includes(value), 'a secret value is not in the browser code')

    const json = JSON.stringify((await s.get(`/api/chef/dishes/${dish.id}`)).data)
    for (const field of ['tripo_task_id', 'image_path', 'model_path', 'chef_id']) assert.ok(!json.includes(field), `${field} is not in the API answer`)
  })

})

suite('settings: profile', () => {
  it('saves first and last name and a unique username, and shows them back', async () => {
    assert.equal((await new Session().get('/api/account')).status, 401)
    const { s } = await signUp('Profile Chef')
    const before = await s.get('/api/account')
    assert.equal(before.status, 200)
    assert.equal(before.data.profile.firstName, 'Profile')
    assert.equal(before.data.profile.lastName, 'Chef')

    const handle = `chef.${Date.now().toString(36)}`
    const saved = await s.patch('/api/account', { firstName: ' Nadia ', lastName: 'Haddad', username: handle.toUpperCase() })
    assert.equal(saved.status, 200)
    assert.equal(saved.data.name, 'Nadia Haddad', 'the name shown across the app follows the two parts')
    assert.equal(saved.data.username, handle, 'usernames are stored lower-case')
    assert.equal((await s.get('/api/auth/me')).data.user.name, 'Nadia Haddad')

    const { s: other } = await signUp('Other Chef')
    assert.equal((await other.patch('/api/account', { firstName: 'Other', lastName: '', username: handle })).status, 409, 'a taken username is refused')
    assert.equal((await other.patch('/api/account', { firstName: 'Other', lastName: '', username: 'no spaces allowed' })).status, 400)
    assert.equal((await other.patch('/api/account', { firstName: '  ', lastName: '', username: '' })).status, 400, 'a first name is required')
  })

  it('uploads a real photo, refuses anything that is not one, and removes it', async () => {
    const { s } = await signUp('Photo Chef')
    const upload = (bytes: Uint8Array, type: string) => {
      const form = new FormData()
      form.set('photo', new Blob([Buffer.from(bytes)], { type }), 'me.png')
      return s.request('/api/account/photo', { method: 'POST', body: form })
    }
    assert.equal((await upload(new TextEncoder().encode('not an image at all'), 'image/png')).status, 400, 'the bytes decide, not the claimed type')

    const ok = await upload(PNG, 'image/png')
    assert.equal(ok.status, 200)
    assert.ok(ok.data.avatarUrl, 'it has an address')
    assert.equal((await fetch(ok.data.avatarUrl)).status, 200, 'and the photo is served')
    assert.equal((await s.get('/api/account')).data.profile.avatarUrl, ok.data.avatarUrl)

    const removed = await s.request('/api/account/photo', { method: 'DELETE' })
    assert.equal(removed.status, 200)
    assert.equal((await s.get('/api/account')).data.profile.avatarUrl, null)
    assert.equal((await fetch(ok.data.avatarUrl)).status === 200, false, 'the old file is gone')
  })
})
