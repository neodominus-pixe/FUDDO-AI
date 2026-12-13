import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { cache } from 'react'
import type { AdminData } from '../admin-types'
import { config } from '../config'
import { REMEMBER_COOKIE, REMEMBER_SECONDS, sessionCookie } from './cookies'
import { databaseLimiter, memoryLimiter } from './limiter'
import {
  BackendError,
  type Backend,
  type RateLimiter,
  type User,
} from './types'

// Supabase implementation of the Backend contract.
//   Auth        Supabase Auth (GoTrue), session in HttpOnly cookies managed by @supabase/ssr
//   Data        Postgres behind Row Level Security; user-scoped calls use the caller's own session
//   Service key only for things no user may do: the Auth admin API, the shared rate limiter, the studio's paid fields

type DbError = { code?: string; message: string; status?: number }

/** PostgREST turns `raise ... using errcode = 'PT404'` into an HTTP 404; recover the status and the intended message. */
function fail(error: DbError, what = 'database'): never {
  const match = /^PT(\d{3})$/.exec(error.code ?? '')
  if (match) throw new BackendError(error.message, Number(match[1]), error.code)
  console.error(`[fuddo] ${what} error:`, error.code, error.message)
  throw new BackendError('Something went wrong on the server. Please try again.', 500, error.code)
}

function rpcResult<T>(result: { data: T | null; error: DbError | null }, what?: string): T {
  if (result.error) fail(result.error, what)
  return result.data as T
}

/** Remember the choice for this browser before the session cookie is written, so the cookie gets the right lifetime. */
async function rememberChoice(remember: boolean) {
  const jar = await cookies()
  jar.set(REMEMBER_COOKIE, remember ? '1' : '0', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: REMEMBER_SECONDS,
  })
}

export async function userClient(): Promise<SupabaseClient> {
  const c = config()
  const jar = await cookies()
  const remember = jar.get(REMEMBER_COOKIE)?.value === '1'
  return createServerClient(c.supabaseUrl, c.anonKey, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list: { name: string; value: string; options: object }[]) => {
        for (const { name, value, options } of list) {
          try {
            jar.set(name, value, sessionCookie(options as Record<string, unknown>, value, remember))
          } catch {
            // Server Components cannot write cookies; proxy.ts refreshes the session on the way in.
          }
        }
      },
    },
  })
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } as const

function anonClient(): SupabaseClient {
  const c = config()
  return createClient(c.supabaseUrl, c.anonKey, noSession)
}

let service: SupabaseClient | null | undefined
function serviceClient(): SupabaseClient | null {
  if (service !== undefined) return service
  const c = config()
  service = c.serviceKey ? createClient(c.supabaseUrl, c.serviceKey, noSession) : null
  return service
}

export function requireService(): SupabaseClient {
  const s = serviceClient()
  if (!s) throw new BackendError('This needs SUPABASE_SERVICE_ROLE_KEY to be set on the server.', 503, 'no_service_key')
  return s
}

/** A profile photo's public address (the media bucket is public), or null. The profile row is read with select('*'),
 *  so this also works on a database the profile-settings migration has not reached yet. */
export function avatarUrl(sb: SupabaseClient, path: unknown): string | null {
  return typeof path === 'string' && path ? sb.storage.from('media').getPublicUrl(path).data.publicUrl : null
}

// One lookup per request, however many layouts and pages ask who is signed in.
const readCurrentUser = cache(async (): Promise<User | null> => {
  const sb = await userClient()
  const { data, error } = await sb.auth.getUser()
  if (error || !data.user) return null
  const { data: profile } = await sb.from('profiles').select('*').eq('id', data.user.id).maybeSingle()
  if (!profile || profile.disabled) return null
  return {
    id: data.user.id,
    name: profile.name,
    email: data.user.email ?? '',
    role: profile.role,
    createdAt: profile.created_at,
    avatarUrl: avatarUrl(sb, profile.avatar_path),
  }
})

const limiter: RateLimiter = {
  isLimited: (key, limit) => limiterImpl().isLimited(key, limit),
  hit: (key, limit, windowMs, cost) => limiterImpl().hit(key, limit, windowMs, cost),
  clear: (key) => limiterImpl().clear(key),
}
let limiterCache: RateLimiter | undefined
function limiterImpl(): RateLimiter {
  const s = serviceClient()
  return (limiterCache ??= s ? databaseLimiter(s) : memoryLimiter())
}

export const supabaseBackend: Backend = {
  kind: 'supabase',
  limiter,

  // Accounts -----------------------------------------------------------------

  currentUser: readCurrentUser,

  async registrationOpen() {
    const { data, error } = await anonClient().rpc('registration_open')
    if (error) fail(error, 'settings')
    return data !== false
  },

  async signUp({ name, email, password }, remember) {
    await rememberChoice(remember)
    const sb = await userClient()
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } })
    if (error) {
      if (error.code === 'user_already_exists') throw new BackendError('Unable to create this account. Try signing in.', 409, error.code)
      if (error.code === 'weak_password') throw new BackendError(error.message, 400, error.code)
      if (error.status === 429) throw new BackendError('Too many attempts. Try again later.', 429, error.code)
      console.error('[fuddo] signUp failed:', error.code, error.message)
      throw new BackendError('Unable to create this account.', error.status && error.status < 500 ? error.status : 400, error.code)
    }
    if (!data.session) return { pending: true as const } // email confirmation required
    const user = await readCurrentUserUncached(sb)
    if (!user) throw new BackendError('Unable to create this account.', 500)
    return { user }
  },

  async signIn({ email, password }, remember) {
    await rememberChoice(remember)
    const sb = await userClient()
    const { data, error } = await sb.auth.signInWithPassword({ email, password })
    if (error || !data.user) {
      if (error?.code === 'email_not_confirmed') throw new BackendError('Confirm your email address first, then sign in.', 403, error.code)
      if (error?.status === 429) throw new BackendError('Too many attempts. Try again later.', 429, error.code)
      // Wrong password, unknown account and suspended account all look the same from outside.
      throw new BackendError('Incorrect email or password.', 401, 'invalid_credentials')
    }
    const user = await readCurrentUserUncached(sb)
    if (!user) {
      await sb.auth.signOut({ scope: 'local' })
      throw new BackendError('Incorrect email or password.', 401, 'invalid_credentials')
    }
    return user
  },

  async signOut() {
    const sb = await userClient()
    await sb.auth.signOut({ scope: 'local' }) // revokes this session and clears the cookies
  },

  async requestPasswordReset(email, redirectTo) {
    const sb = await userClient()
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo })
    // Deliberately silent: the caller must not learn whether the address is registered, nor whether the mail server pushed back.
    if (error) console.error('[fuddo] password reset request failed:', error.code, error.message)
  },

  async exchangeRecoveryCode(code) {
    const sb = await userClient()
    const { error } = await sb.auth.exchangeCodeForSession(code)
    if (error) {
      console.error('[fuddo] recovery code rejected:', error.code, error.message)
      return false
    }
    // A suspended account must not be able to sign back in through a reset link.
    const user = await readCurrentUserUncached(sb)
    if (!user) {
      await sb.auth.signOut({ scope: 'local' })
      return false
    }
    return true
  },

  async changePassword(password) {
    const user = await readCurrentUser()
    if (!user) throw new BackendError('This reset link has expired. Request a new one.', 401)
    const sb = await userClient()
    const { error } = await sb.auth.updateUser({ password })
    if (error) {
      if (error.code === 'weak_password' || error.code === 'same_password') throw new BackendError(error.message, 400, error.code)
      console.error('[fuddo] password change failed:', error.code, error.message)
      throw new BackendError('Could not change the password. Please try again.', 400, error.code)
    }
    // Anyone who had the old password (or a stolen session) is signed out; this browser stays signed in.
    await sb.auth.signOut({ scope: 'others' })
  },

  // Administration -------------------------------------------------------------

  async adminOverview() {
    const sb = await userClient()
    const data = rpcResult<Omit<AdminData, 'imageProvider' | 'modelProvider'>>(await sb.rpc('admin_overview'), 'admin')
    const c = config()
    return { ...data, imageProvider: c.imageProvider, modelProvider: c.modelProvider }
  },

  async adminCreateUser({ name, email, password, role }) {
    const sb = await userClient()
    rpcResult(await sb.rpc('admin_record', { p_action: 'Creating account', p_target: email }), 'admin') // also proves the caller is an admin
    const svc = requireService()
    // Approve this exact email for the next two minutes so the registration guard lets it through while sign-up is closed.
    const allowed = await svc.rpc('allow_registration', { p_email: email })
    if (allowed.error) fail(allowed.error, 'admin')
    const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } })
    if (error || !data.user) {
      if (error?.code === 'email_exists') throw new BackendError('An account already uses that email.', 409, error.code)
      if (error?.code === 'weak_password') throw new BackendError(error.message, 400, error.code)
      console.error('[fuddo] createUser failed:', error?.code, error?.message)
      throw new BackendError('Unable to create the account.', 500)
    }
    if (role === 'admin') {
      const { error: roleError } = await svc.from('profiles').update({ role: 'admin' }).eq('id', data.user.id)
      if (roleError) fail(roleError, 'admin')
    }
  },

  async adminUpdateUser({ id, name, email, role, disabled }) {
    const sb = await userClient()
    rpcResult(await sb.rpc('admin_check_profile_update', { p_id: id, p_role: role, p_disabled: disabled }), 'admin')
    const svc = requireService()
    const { error } = await svc.auth.admin.updateUserById(id, {
      email,
      email_confirm: true,
      // Banning stops the refresh token from working; the database function below also ends the session.
      ban_duration: disabled ? '876000h' : 'none',
    })
    if (error) {
      if (error.code === 'email_exists') throw new BackendError('An account already uses that email.', 409, error.code)
      console.error('[fuddo] updateUser failed:', error.code, error.message)
      throw new BackendError('Unable to save changes. Please try again.', 500)
    }
    rpcResult(await sb.rpc('admin_apply_profile_update', { p_id: id, p_name: name, p_email: email, p_role: role, p_disabled: disabled }), 'admin')
  },

  async adminSetPassword(id, password) {
    const sb = await userClient()
    rpcResult(await sb.rpc('admin_record', { p_action: 'Changing a password', p_target: id }), 'admin')
    const svc = requireService()
    const { error } = await svc.auth.admin.updateUserById(id, { password })
    if (error) {
      if (error.code === 'weak_password') throw new BackendError(error.message, 400, error.code)
      console.error('[fuddo] setPassword failed:', error.code, error.message)
      throw new BackendError('Unable to change the password.', 500)
    }
    rpcResult(await sb.rpc('admin_revoke_sessions', { p_id: id }), 'admin')
  },

  async adminRevokeSessions(id) {
    rpcResult(await (await userClient()).rpc('admin_revoke_sessions', { p_id: id }), 'admin')
  },

  async adminClearAttempts(id) {
    rpcResult(await (await userClient()).rpc('admin_clear_attempts', { p_id: id }), 'admin')
  },

  async adminSetRegistration(open) {
    rpcResult(await (await userClient()).rpc('admin_set_registration', { p_open: open }), 'admin')
  },

  async adminRecord(action, target) {
    rpcResult(await (await userClient()).rpc('admin_record', { p_action: action, p_target: target }), 'admin')
  },
}

/** Same lookup as currentUser(), for the client that just signed in and so has fresh cookies not yet in the request. */
async function readCurrentUserUncached(sb: SupabaseClient): Promise<User | null> {
  const { data } = await sb.auth.getUser()
  if (!data.user) return null
  const { data: profile } = await sb.from('profiles').select('*').eq('id', data.user.id).maybeSingle()
  if (!profile || profile.disabled) return null
  return { id: data.user.id, name: profile.name, email: data.user.email ?? '', role: profile.role, createdAt: profile.created_at, avatarUrl: avatarUrl(sb, profile.avatar_path) }
}
