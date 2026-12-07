import { Hono } from 'hono'


import { audit } from '../lib/audit'
import { badRequest, forbidden, notFound } from '../lib/errors'
import { assertSameOrigin, nowIso, parseBody, readJson } from '../lib/http'
import { recomputeRating } from '../lib/reviews'
import { toReview } from '../lib/serialize'
import { requireUser } from '../lib/session'
import { reviewSchema } from '../lib/validate'
import type { AppContext, AppEnv, ReviewRow } from '../types'

const reviews = new Hono<AppEnv>()

async function loadReview(c: AppContext, id: string) {
  const row = await c.env.DB.prepare('SELECT * FROM reviews WHERE id = ?')
    .bind(id)
    .first<ReviewRow>()
  if (!row) throw notFound('书评不存在')
  return row
}

reviews.patch('/:id', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const row = await loadReview(c, c.req.param('id'))
  if (row.user_id !== user.id && user.role !== 'admin')
    throw forbidden('只能编辑自己的书评')
  if (row.status === 'hidden' && user.role !== 'admin') {
    throw forbidden('这条书评已被隐藏，无法编辑')
  }

  const input = parseBody(reviewSchema, await readJson(c))
  await c.env.DB.prepare(
    'UPDATE reviews SET rating = ?, content = ?, updated_at = ? WHERE id = ?',
  )
    .bind(input.rating, input.content, nowIso(), row.id)
    .run()
  await recomputeRating(c.env.DB, row.public_book_id)
  await audit(c, 'review.update', 'review', row.id, { rating: input.rating })

  const saved = await c.env.DB.prepare(
    `SELECT r.*, u.name AS user_name FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.id = ?`,
  )
    .bind(row.id)
    .first<ReviewRow>()
  return c.json({ review: saved ? toReview(saved, user.id) : null })
})

reviews.delete('/:id', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const row = await loadReview(c, c.req.param('id'))
  if (row.user_id !== user.id && user.role !== 'admin')
    throw forbidden('只能删除自己的书评')

  await c.env.DB.prepare('DELETE FROM reviews WHERE id = ?').bind(row.id).run()
  await recomputeRating(c.env.DB, row.public_book_id)
  await audit(c, 'review.delete', 'review', row.id, {
    byAdmin: row.user_id !== user.id,
    publicBookId: row.public_book_id,
  })
  return c.json({ ok: true })
})

/** Admin moderation: hide or restore a review. */
reviews.post('/:id/visibility', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  if (user.role !== 'admin') throw forbidden('需要管理员权限')
  const row = await loadReview(c, c.req.param('id'))
  const input = await readJson(c)
  const hidden = (input as { hidden?: unknown }).hidden
  if (typeof hidden !== 'boolean') throw badRequest('参数不合法')

  await c.env.DB.prepare(
    'UPDATE reviews SET status = ?, updated_at = ? WHERE id = ?',
  )
    .bind(hidden ? 'hidden' : 'visible', nowIso(), row.id)
    .run()
  await recomputeRating(c.env.DB, row.public_book_id)
  await audit(c, hidden ? 'review.hide' : 'review.unhide', 'review', row.id)
  return c.json({ ok: true, hidden })
})

export default reviews
