import { Hono } from 'hono'


import { audit } from '../lib/audit'
import { badRequest, conflict } from '../lib/errors'
import { assertSameOrigin, nowIso, parseBody, readJson } from '../lib/http'
import { enforceRateLimit } from '../lib/rate'
import { requireUser } from '../lib/session'
import { reportSchema } from '../lib/validate'
import type { AppEnv } from '../types'

const reports = new Hono<AppEnv>()

reports.post('/', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  await enforceRateLimit(c, {
    key: 'report:create',
    limit: 10,
    windowSeconds: 3600,
    identifier: user.id,
    message: '举报过于频繁，请稍后再试',
  })

  const input = parseBody(reportSchema, await readJson(c))
  if (input.targetType === 'user' && input.targetId === user.id) {
    throw badRequest('不能举报自己')
  }

  const exists =
    input.targetType === 'review'
      ? await c.env.DB.prepare('SELECT id FROM reviews WHERE id = ?')
          .bind(input.targetId)
          .first()
      : input.targetType === 'public_book'
        ? await c.env.DB.prepare('SELECT id FROM public_books WHERE id = ?')
            .bind(input.targetId)
            .first()
        : await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
            .bind(input.targetId)
            .first()
  if (!exists) throw badRequest('举报对象不存在')

  const duplicate = await c.env.DB.prepare(
    "SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'",
  )
    .bind(user.id, input.targetType, input.targetId)
    .first<{ id: string }>()
  if (duplicate) throw conflict('你已举报过该内容，我们会尽快处理')

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO reports (id, reporter_id, reporter_name, target_type, target_id, reason, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
  )
    .bind(
      id,
      user.id,
      user.name,
      input.targetType,
      input.targetId,
      input.reason,
      nowIso(),
    )
    .run()
  await audit(c, 'report.create', input.targetType, input.targetId, {
    reason: input.reason,
  })
  return c.json({ ok: true, id }, 201)
})

export default reports
