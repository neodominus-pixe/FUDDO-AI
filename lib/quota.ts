import 'server-only'
import { backend, BackendError } from './backend'
import { config } from './config'

// Requests per person per minute on the studio's routes, so that one account in a loop cannot slow the server down for
// everyone else. Chat is the strictest because each message can start a paid image.
const PER_MINUTE = { chat: 20, build: 10, poll: 120 } as const

export async function enforceRate(userId: string, action: keyof typeof PER_MINUTE) {
  const limited = await backend.limiter.hit(`${action}:${userId}`, PER_MINUTE[action], 60_000)
  if (limited) throw new BackendError('That is a lot of requests in a short time. Please wait a minute and try again.', 429, 'rate_limited', 60)
}

/**
 * Counts a chef's paid image generations against an hourly allowance, at the moment one is about to be paid
 * for. The free stand-in never reaches this, so trying the studio without keys costs nothing.
 */
export function generationQuota(userId: string) {
  return {
    beforePaid: async () => {
      const limited = await backend.limiter.hit(`gen:${userId}`, config().generationLimitPerHour, 60 * 60_000)
      if (limited) throw new BackendError('You have reached the hourly image limit. It resets within the hour.', 429, 'quota', 3600)
    },
  }
}
