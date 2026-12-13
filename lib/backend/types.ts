import type { AdminData } from '../admin-types'

// The contract between the app and its data store. The API routes and pages talk to this interface only;
// lib/backend/supabase.ts is the implementation, and tests can supply a fake.

import type { Role } from '../roles'
export type { Role }

/** `avatarUrl` is the profile photo's public address, or null when there is none. */
export type User = { id: string; name: string; email: string; role: Role; createdAt: string; avatarUrl?: string | null }

/** Errors that map straight onto an HTTP response. */
export class BackendError extends Error {
  constructor(
    message: string,
    readonly status: number = 500,
    readonly code?: string,
    /** Seconds until a rate-limited caller may retry. */
    readonly retryAfter?: number,
  ) {
    super(message)
    this.name = 'BackendError'
  }
}

type SignUpInput = { name: string; email: string; password: string }
type SignInInput = { email: string; password: string }

export interface RateLimiter {
  /** True when the key has used up its budget of `limit`. Does not count a hit. */
  isLimited(key: string, limit: number): Promise<boolean>
  /** Counts `cost` hits. True when that put the key over its budget of `limit`. */
  hit(key: string, limit: number, windowMs: number, cost?: number): Promise<boolean>
  clear(key: string): Promise<void>
}

export interface Backend {
  readonly kind: string

  // Accounts -----------------------------------------------------------------
  currentUser(): Promise<User | null>
  registrationOpen(): Promise<boolean>
  /** `pending` means the account exists but must confirm its email before signing in. */
  signUp(input: SignUpInput, remember: boolean): Promise<{ user: User } | { pending: true }>
  signIn(input: SignInInput, remember: boolean): Promise<User>
  signOut(): Promise<void>
  /** Emails a reset link. Says nothing about whether the address has an account. */
  requestPasswordReset(email: string, redirectTo: string): Promise<void>
  /** Turns the one-time code from a reset link into a session. False if the link was invalid or used. */
  exchangeRecoveryCode(code: string): Promise<boolean>
  /** Sets a new password for the signed-in person and ends every other session. */
  changePassword(password: string): Promise<void>

  // Administration (all require an administrator) ---------------------------
  adminOverview(): Promise<AdminData>
  adminCreateUser(input: { name: string; email: string; password: string; role: Role }): Promise<void>
  adminUpdateUser(input: { id: string; name: string; email: string; role: Role; disabled: boolean }): Promise<void>
  adminSetPassword(id: string, password: string): Promise<void>
  adminRevokeSessions(id: string): Promise<void>
  adminClearAttempts(id: string): Promise<void>
  adminSetRegistration(open: boolean): Promise<void>
  adminRecord(action: string, target: string): Promise<void>

  readonly limiter: RateLimiter
}
