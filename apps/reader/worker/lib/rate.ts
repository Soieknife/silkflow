import type { AppContext } from '../types'

import { tooManyRequests } from './errors'
import { clientIp } from './http'

/**
 * Fixed-window rate limiting backed by D1. Keys are scoped by route + identity
 * so a noisy client cannot exhaust another route's budget.
 */
export async function enforceRateLimit(
  c: AppContext,
  options: {
    key: string
    limit: number
    windowSeconds: number
    identifier?: string
    message?: string
  },
): Promise<void> {
  const identifier = options.identifier ?? clientIp(c)
  const key = `${options.key}:${identifier}`
  const windowStart =
    Math.floor(Date.now() / 1000 / options.windowSeconds) *
    options.windowSeconds

  const row = await c.env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start
                    THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
  )
    .bind(key, windowStart)
    .first<{ count: number }>()

  if ((row?.count ?? 0) > options.limit) {
    throw tooManyRequests(options.message)
  }
}

/** Opportunistically prune stale counters; failures are non-fatal. */
export async function pruneRateLimits(c: AppContext): Promise<void> {
  const cutoff = Math.floor(Date.now() / 1000) - 86_400
  await c.env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?')
    .bind(cutoff)
    .run()
}
