
import type { SessionResponse } from '@shared/types'
import { Hono } from 'hono'

import { runtimeConfig } from '../env'
import { audit } from '../lib/audit'
import { conflict, forbidden, unauthorized } from '../lib/errors'
import {
  assertSameOrigin,
  clientIp,
  nowIso,
  parseBody,
  readJson,
} from '../lib/http'
import { hashPassword, verifyPassword } from '../lib/password'
import { enforceRateLimit } from '../lib/rate'
import { toUser } from '../lib/serialize'
import {
  clearSessionCookie,
  createSession,
  destroySession,
  setSessionCookie,
} from '../lib/session'
import { loginSchema, signupSchema } from '../lib/validate'
import type { AppContext, AppEnv, UserRow } from '../types'

const auth = new Hono<AppEnv>()

/** Creates a session, refreshes login metadata and returns the public user. */
async function startSession(c: AppContext, row: UserRow) {
  const { token, expiresAt } = await createSession(c, row.id)
  setSessionCookie(c, token, expiresAt)

  const now = nowIso()
  await c.env.DB.batch([
    c.env.DB.prepare(
      'DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?',
    ).bind(row.id, now),
    c.env.DB.prepare(
      'UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?',
    ).bind(now, now, row.id),
  ])

  const user = toUser({ ...row, last_login_at: now })
  c.set('user', user)
  return user
}

auth.post('/signup', async (c) => {
  assertSameOrigin(c)
  await enforceRateLimit(c, {
    key: 'signup',
    limit: 30,
    windowSeconds: 3600,
    message: '注册过于频繁，请稍后再试',
  })

  const input = parseBody(signupSchema, await readJson(c))
  const existing = await c.env.DB.prepare(
    'SELECT id FROM users WHERE email_normalized = ?',
  )
    .bind(input.email)
    .first<{ id: string }>()
  if (existing) throw conflict('该邮箱已注册，请直接登录')

  const config = runtimeConfig(c.env)
  // Email-based bootstrap is a development convenience only: without email
  // verification, trusting an address on a public deployment allows squatting.
  const role =
    !config.isProduction && config.adminEmails.includes(input.email)
      ? 'admin'
      : 'user'
  const id = crypto.randomUUID()
  const now = nowIso()
  const passwordHash = await hashPassword(input.password)

  try {
    await c.env.DB.prepare(
      `INSERT INTO users (id, email, email_normalized, password_hash, name, role, status, created_at, updated_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    )
      .bind(
        id,
        input.email,
        input.email,
        passwordHash,
        input.name,
        role,
        now,
        now,
        now,
      )
      .run()
  } catch (error) {
    console.error('signup insert failed', error)
    throw conflict('该邮箱已注册，请直接登录')
  }

  const row: UserRow = {
    id,
    email: input.email,
    email_normalized: input.email,
    password_hash: '',
    name: input.name,
    role: role as UserRow['role'],
    status: 'active',
    created_at: now,
    updated_at: now,
    last_login_at: now,
  }
  const user = await startSession(c, row)
  await audit(c, 'auth.signup', 'user', id, { role })
  return c.json({ user }, 201)
})

auth.post('/login', async (c) => {
  assertSameOrigin(c)
  const input = parseBody(loginSchema, await readJson(c))

  await enforceRateLimit(c, {
    key: 'login',
    limit: 30,
    windowSeconds: 900,
    identifier: `${clientIp(c)}:${input.email}`,
    message: '登录尝试过于频繁，请稍后再试',
  })

  const row = await c.env.DB.prepare(
    'SELECT * FROM users WHERE email_normalized = ?',
  )
    .bind(input.email)
    .first<UserRow>()

  if (!row) {
    // Equalize timing so account existence is not leaked.
    await verifyPassword(
      input.password,
      'pbkdf2$1$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    )
    throw unauthorized('邮箱或密码不正确')
  }

  const valid = await verifyPassword(input.password, row.password_hash)
  if (!valid) throw unauthorized('邮箱或密码不正确')
  if (row.status === 'banned')
    throw forbidden('该账号已被停用，如有疑问请联系管理员')

  const config = runtimeConfig(c.env)
  let effective = row
  if (
    !config.isProduction &&
    config.adminEmails.includes(row.email_normalized) &&
    row.role !== 'admin'
  ) {
    await c.env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?")
      .bind(row.id)
      .run()
    effective = { ...row, role: 'admin' }
  }

  const user = await startSession(c, effective)
  await audit(c, 'auth.login', 'user', row.id)
  return c.json({ user })
})

auth.post('/logout', async (c) => {
  assertSameOrigin(c)
  const sessionId = c.get('sessionId')
  if (sessionId) {
    await destroySession(c, sessionId)
    await audit(c, 'auth.logout', 'session', sessionId)
  }
  clearSessionCookie(c)
  return c.json({ ok: true })
})

auth.get('/session', async (c) => {
  const body: SessionResponse = { user: c.get('user') }
  return c.json(body)
})

export default auth
