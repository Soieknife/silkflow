import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import type { Env } from './env'
import { ApiError } from './lib/errors'
import { errorResponseBody, securityHeaders } from './lib/http'
import { getLibrary } from './lib/object-store'
import { currentSession } from './lib/session'
import admin from './routes/admin'
import auth from './routes/auth'
import books from './routes/books'
import me from './routes/me'
import publicLibrary from './routes/public'
import reports from './routes/reports'
import reviews from './routes/reviews'
import submissions from './routes/submissions'
import uploads from './routes/uploads'
import type { AppEnv } from './types'

const app = new Hono<AppEnv>()

// Static asset responses carry their own security headers via `public/_headers`;
// only API responses are rewritten here (asset headers are immutable).
app.use('/api/*', securityHeaders())

app.use('*', async (c, next) => {
  c.set('requestId', crypto.randomUUID())
  c.set('user', null)
  c.set('sessionId', null)
  const session = await currentSession(c)
  if (session) {
    c.set('user', session.user)
    c.set('sessionId', session.sessionId)
  }
  await next()
})

app.use('/api/*', async (c, next) => {
  c.header('cache-control', 'no-store')
  c.header('x-request-id', c.get('requestId'))
  await next()
})

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json(
      errorResponseBody(error),
      error.status as ContentfulStatusCode,
    )
  }
  console.error('unhandled error', c.get('requestId'), error)
  return c.json(
    { error: 'internal_error', message: '服务器开小差了，请稍后再试' },
    500,
  )
})

app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'not_found', message: '接口不存在' }, 404)
  }
  return c.env.ASSETS.fetch(c.req.raw)
})

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    app: c.env.APP_NAME ?? 'SilkReader',
    time: new Date().toISOString(),
    environment: c.env.ENVIRONMENT ?? 'production',
  }),
)

app.route('/api/auth', auth)
app.route('/api/me', me)
app.route('/api/books', books)
app.route('/api/uploads', uploads)
app.route('/api/public', publicLibrary)
app.route('/api/submissions', submissions)
app.route('/api/reviews', reviews)
app.route('/api/reports', reports)
app.route('/api/admin', admin)

/** Fallback for non-API requests (assets normally bypass the Worker). */
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

/**
 * Nightly maintenance: drop abandoned staging uploads and expired sessions,
 * then prune stale rate-limit counters.
 */
async function scheduled(env: Env): Promise<void> {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  let cursor: string | undefined
  do {
    const listed = await getLibrary(env).list({
      prefix: 'staging/',
      cursor,
      limit: 500,
    })
    const stale = listed.objects
      .filter(
        (object) => (object.uploaded ? object.uploaded.getTime() : 0) < cutoff,
      )
      .map((object) => object.key)
    if (stale.length > 0) await getLibrary(env).delete(stale)
    cursor = listed.truncated ? listed.cursor : undefined
  } while (cursor)

  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(
      Math.floor(Date.now() / 1000) - 86_400,
    ),
  ])
}

export default {
  fetch: app.fetch,
  scheduled: (
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) => {
    ctx.waitUntil(scheduled(env))
  },
}
