import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BackendError } from './backend/types'

// The credit ledger, as the routes use it (the rules live in the database: see the brain_and_credits migration).
// Paid work holds credits first, then settles with what it really cost, or releases the hold when it fails.
// Free samples cost nothing, so they never touch the ledger. Always called with the service client.

export type CreditCosts = { message: number; image: number; build: number }

/** What each paid action costs, in credits. */
export async function creditCosts(sb: SupabaseClient): Promise<CreditCosts> {
  const { data, error } = await sb.from('credit_settings').select('key, value')
  if (error) throw error
  const v = Object.fromEntries((data as { key: string; value: number }[]).map((r) => [r.key, r.value]))
  return { message: v['cost.message'] ?? 0, image: v['cost.image'] ?? 0, build: v['cost.build'] ?? 0 }
}

/** Holds `amount` credits for paid work; null when there is nothing to hold. Refuses when the account cannot pay. */
export async function holdCredits(svc: SupabaseClient, accountId: string, amount: number, reason: string, refId: string | null = null): Promise<string | null> {
  if (amount <= 0) return null
  const { data, error } = await svc.rpc('credit_hold', { p_account: accountId, p_amount: amount, p_reason: reason, p_ref: refId })
  if (error?.code === 'FC001') throw new BackendError('You are out of credits. Ask an administrator to add more.', 402, 'no_credits')
  if (error?.code === 'FC002') throw new BackendError('The daily safety limit for administrators is reached. It resets at midnight (UTC).', 429, 'daily_ceiling', 3600)
  if (error) throw error
  return data as string
}

/** Closes a hold with what the work really cost. Settling a hold twice, or no hold, changes nothing. */
export async function settleCredits(svc: SupabaseClient, holdId: string | null, amount: number) {
  if (!holdId) return
  const { error } = await svc.rpc('credit_settle', { p_hold: holdId, p_amount: amount })
  if (error) throw error
}

/** Gives a hold back in full. Never throws: a release that fails is logged, and the work's own error is what matters. */
export async function releaseCredits(svc: SupabaseClient, holdId: string | null) {
  if (!holdId) return
  const { error } = await svc.rpc('credit_release', { p_hold: holdId })
  if (error) console.error('[fuddo] releasing a credit hold failed:', holdId, error)
}

export async function grantCredits(svc: SupabaseClient, accountId: string, amount: number, note: string, byId: string) {
  const { error } = await svc.rpc('credit_grant', { p_account: accountId, p_amount: amount, p_note: note, p_by: byId })
  if (error?.code === '22023') throw new BackendError(error.message, 400)
  if (error) throw error
}

/** Every account's balance, for the admin dashboard. Accounts with no entries are not listed (their balance is 0). */
export async function creditBalances(svc: SupabaseClient): Promise<Record<string, number>> {
  const { data, error } = await svc.rpc('credit_balances')
  if (error) throw error
  return Object.fromEntries((data as { account_id: string; balance: number }[]).map((r) => [r.account_id, r.balance]))
}
