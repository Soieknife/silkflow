import type { MeResponse, UserSettings } from '@shared/types'
import { Hono } from 'hono'

import { runtimeConfig } from '../env'
import { audit } from '../lib/audit'
import { badRequest, conflict } from '../lib/errors'
import { assertSameOrigin, nowIso, parseBody, readJson } from '../lib/http'
import { hashPassword, verifyPassword } from '../lib/password'
import { destroyAllSessions, requireUser } from '../lib/session'
import { defaultSettings } from '../lib/settings'
import { deleteObjects } from '../lib/storage'
import { safeJsonParse } from '../lib/utils'
import {
  changePasswordSchema,
  deleteAccountSchema,
  settingsSchema,
  updateProfileSchema,
} from '../lib/validate'
import type { AppContext, AppEnv } from '../types'

const me = new Hono<AppEnv>()

async function statsFor(
  c: AppContext,
  userId: string,
): Promise<MeResponse['stats']> {
  const rows = await c.env.DB.prepare(
    `SELECT
       COUNT(*) AS books,
       SUM(CASE WHEN status = 'reading' THEN 1 ELSE 0 END) AS reading,
       SUM(CASE WHEN status = 'finished' THEN 1 ELSE 0 END) AS finished,
       COALESCE(SUM(file_size), 0) AS storage
     FROM books WHERE user_id = ?`,
  )
    .bind(userId)
    .first<{
      books: number
      reading: number
      finished: number
      storage: number
    }>()

  return {
    books: Number(rows?.books ?? 0),
    reading: Number(rows?.reading ?? 0),
    finished: Number(rows?.finished ?? 0),
    storageBytes: Number(rows?.storage ?? 0),
    storageLimitBytes: runtimeConfig(c.env).maxStorageBytes,
  }
}

me.get('/', async (c) => {
  const user = requireUser(c)
  const body: MeResponse = { user, stats: await statsFor(c, user.id) }
  return c.json(body)
})

me.patch('/', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const input = parseBody(updateProfileSchema, await readJson(c))
  if (!input.name) throw badRequest('没有需要更新的内容')

  await c.env.DB.prepare(
    'UPDATE users SET name = ?, updated_at = ? WHERE id = ?',
  )
    .bind(input.name, nowIso(), user.id)
    .run()
  await audit(c, 'user.update', 'user', user.id, { fields: Object.keys(input) })
  return c.json({ user: { ...user, name: input.name } })
})

me.post('/password', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const input = parseBody(changePasswordSchema, await readJson(c))

  const row = await c.env.DB.prepare(
    'SELECT password_hash FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first<{ password_hash: string }>()
  const valid =
    row && (await verifyPassword(input.currentPassword, row.password_hash))
  if (!valid) throw badRequest('当前密码不正确', 'currentPassword')
  if (input.currentPassword === input.newPassword) {
    throw badRequest('新密码不能与当前密码相同', 'newPassword')
  }

  const hash = await hashPassword(input.newPassword)
  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',
    ).bind(hash, nowIso(), user.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(
      user.id,
      c.get('sessionId') ?? '',
    ),
  ])
  await audit(c, 'user.password.change', 'user', user.id)
  return c.json({ ok: true })
})

me.delete('/', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const input = parseBody(deleteAccountSchema, await readJson(c))

  const row = await c.env.DB.prepare(
    'SELECT password_hash FROM users WHERE id = ?',
  )
    .bind(user.id)
    .first<{ password_hash: string }>()
  if (!row || !(await verifyPassword(input.password, row.password_hash))) {
    throw badRequest('密码不正确', 'password')
  }
  if (user.role === 'admin') {
    const admins = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'",
    ).first<{ n: number }>()
    if (Number(admins?.n ?? 0) <= 1)
      throw conflict('最后一个管理员账号不能删除')
  }

  const books = await c.env.DB.prepare(
    'SELECT file_key, cover_key, shared FROM books WHERE user_id = ?',
  )
    .bind(user.id)
    .all<{ file_key: string; cover_key: string | null; shared: number }>()

  const keys: string[] = []
  for (const book of books.results ?? []) {
    if (!book.shared) {
      keys.push(book.file_key)
      if (book.cover_key) keys.push(book.cover_key)
    }
  }

  const pending = await c.env.DB.prepare(
    "SELECT file_key, cover_key FROM public_books WHERE uploader_id = ? AND status IN ('pending', 'rejected')",
  )
    .bind(user.id)
    .all<{ file_key: string; cover_key: string | null }>()
  for (const submission of pending.results ?? []) {
    keys.push(submission.file_key)
    if (submission.cover_key) keys.push(submission.cover_key)
  }

  await deleteObjects(c, keys)
  await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM public_books WHERE uploader_id = ? AND status IN ('pending', 'rejected')",
    ).bind(user.id),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ])

  await audit(c, 'user.delete', 'user', user.id)
  await destroyAllSessions(c, user.id)
  return c.json({ ok: true })
})

me.get('/settings', async (c) => {
  const user = requireUser(c)
  const row = await c.env.DB.prepare(
    'SELECT data FROM user_settings WHERE user_id = ?',
  )
    .bind(user.id)
    .first<{ data: string }>()
  const stored = safeJsonParse<UserSettings | null>(row?.data, null)
  const settings: UserSettings = {
    reader: { ...defaultSettings().reader, ...stored?.reader },
  }
  return c.json(settings)
})

me.put('/settings', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const input = parseBody(settingsSchema, await readJson(c))
  const settings: UserSettings = {
    reader: { ...defaultSettings().reader, ...input.reader },
  }
  await c.env.DB.prepare(
    `INSERT INTO user_settings (user_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(user.id, JSON.stringify(settings), nowIso())
    .run()
  return c.json(settings)
})

export default me
