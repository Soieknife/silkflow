import { LIMITS } from '@shared/constants'
import { secureHeaders } from 'hono/secure-headers'
import type { z } from 'zod'

import type { AppContext } from '../types'

import { ApiError, badRequest, forbidden } from './errors'

export function securityHeaders() {
  const middleware = secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'blob:'],
      imgSrc: [
        "'self'",
        'data:',
        'blob:',
        'https://*.oss-cn-beijing.aliyuncs.com',
      ],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'blob:', 'https://*.oss-cn-beijing.aliyuncs.com'],
      frameSrc: ["'self'", 'blob:', 'data:'],
      workerSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
    referrerPolicy: 'strict-origin-when-cross-origin',
    xFrameOptions: 'DENY',
    xContentTypeOptions: 'nosniff',
    permissionsPolicy: {
      camera: [],
      microphone: [],
      geolocation: [],
      payment: [],
    },
  })

  return async (
    c: Parameters<typeof middleware>[0],
    next: () => Promise<void>,
  ) => {
    await next()
    // Redirect responses (presigned OSS URLs) have immutable headers; clone
    // them before Hono's middleware tries to inject security headers.
    if (c.res && c.res.status >= 300 && c.res.status < 400) {
      c.res = new Response(c.res.body, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers: new Headers(c.res.headers),
      })
    }
    await middleware(c, async () => {})
  }
}

/**
 * Lightweight CSRF protection: mutating requests must come from the same
 * origin when the browser sends an Origin header. Combined with the
 * `SameSite=Lax` session cookie this blocks cross-site form posts.
 */
export function assertSameOrigin(c: AppContext) {
  const method = c.req.method
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return
  const origin = c.req.header('origin')
  if (!origin) return
  const expected = new URL(c.req.url).origin
  if (origin !== expected) throw forbidden('跨站请求被拒绝')
}

export function clientIp(c: AppContext): string {
  return (
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local'
  )
}

export function requestId(): string {
  return crypto.randomUUID()
}

export async function readJson(c: AppContext): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw badRequest('请求体必须是合法的 JSON')
  }
}

export function parseBody<T extends z.ZodTypeAny>(
  schema: T,
  input: unknown,
): z.infer<T> {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new ApiError(
      400,
      issue?.message || '请求参数不合法',
      'invalid_request',
      issue?.path.join('.') || undefined,
    )
  }
  return result.data
}

export function pageParams(c: AppContext, defaultSize = 20) {
  const page = Math.max(1, Number(c.req.query('page') || 1) || 1)
  const pageSize = Math.min(
    100,
    Math.max(1, Number(c.req.query('pageSize') || defaultSize) || defaultSize),
  )
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export function likeQuery(raw: string | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  if (value.length > LIMITS.title) return value.slice(0, LIMITS.title)
  return value
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function errorResponseBody(error: ApiError) {
  return {
    error: error.code,
    message: error.message,
    field: error.field,
  }
}
