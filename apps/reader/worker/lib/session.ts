
import { SESSION_COOKIE } from '@shared/constants'
import type { User } from '@shared/types'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'

import { runtimeConfig } from '../env'
import type { AppContext, UserRow } from '../types'

import { unauthorized, forbidden } from './errors'
import { nowIso } from './http'
import { randomToken, sha256Hex } from './password'
import { toUser } from './serialize'

export async function createSession(
  c: AppContext,
  userId: string,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken()
  const tokenHash = await sha256Hex(token)
  const days = runtimeConfig(c.env).sessionDays
  const expires = new Date(Date.now() + days * 86_400_000)
  const expiresAt = expires.toISOString()

  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, user_agent, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      userId,
      tokenHash,
      nowIso(),
      expiresAt,
      c.req.header('user-agent')?.slice(0, 255) ?? null,
      c.req.header('cf-connecting-ip') ?? null,
    )
    .run()

  return { token, expiresAt }
}

export function setSessionCookie(
  c: AppContext,
  token: string,
  expiresAt: string,
) {
  const secure = new URL(c.req.url).protocol === 'https:'
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    expires: new Date(expiresAt),
    maxAge: Math.floor((Date.parse(expiresAt) - Date.now()) / 1000),
  })
}

export function clearSessionCookie(c: AppContext) {
  const secure = new URL(c.req.url).protocol === 'https:'
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure, sameSite: 'Lax' })
}

export async function currentSession(
  c: AppContext,
): Promise<{ user: User; sessionId: string } | null> {
  const token = getCookie(c, SESSION_COOKIE)
  if (!token) return null
  const tokenHash = await sha256Hex(token)
  const row = await c.env.DB.prepare(
    `SELECT u.*, s.id AS session_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
      LIMIT 1`,
  )
    .bind(tokenHash, nowIso())
    .first<UserRow & { session_id: string }>()

  if (!row) return null
  if (row.status === 'banned') return null
  return { user: toUser(row), sessionId: row.session_id }
}

export async function destroySession(c: AppContext, sessionId: string) {
  await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?')
    .bind(sessionId)
    .run()
}

export function requireUser(c: AppContext): User {
  const user = c.get('user')
  if (!user) throw unauthorized()
  return user
}

export function requireAdmin(c: AppContext): User {
  const user = requireUser(c)
  if (user.role !== 'admin') throw forbidden('需要管理员权限')
  return user
}

export async function destroyAllSessions(c: AppContext, userId: string) {
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?')
    .bind(userId)
    .run()
}
