import type {
  AdminOverview,
  AdminUser,
  AuditEntry,
  Page,
  PublicBook,
  Report,
} from '@shared/types'
import { Hono } from 'hono'

import { audit } from '../lib/audit'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors'
import {
  assertSameOrigin,
  likeQuery,
  nowIso,
  pageParams,
  parseBody,
  readJson,
} from '../lib/http'
import { recomputeRating } from '../lib/reviews'
import { toPublicBook } from '../lib/serialize'
import { destroyAllSessions, requireAdmin } from '../lib/session'
import { deleteObjects, serveObject } from '../lib/storage'
import { likePattern, truncate } from '../lib/utils'
import {
  adminSubmissionActionSchema,
  adminUserUpdateSchema,
  resolveReportSchema,
} from '../lib/validate'
import type {
  AppContext,
  AppEnv,
  AuditRow,
  PublicBookRow,
  ReportRow,
  UserRow,
} from '../types'

const admin = new Hono<AppEnv>()

admin.use('*', async (c, next) => {
  requireAdmin(c)
  await next()
})

/* ------------------------------------------------------------------ overview */

admin.get('/overview', async (c) => {
  const db = c.env.DB
  const counts = await db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM users WHERE status = 'banned') AS banned_users,
        (SELECT COUNT(*) FROM books) AS books,
        (SELECT COUNT(*) FROM public_books WHERE status = 'approved') AS public_books,
        (SELECT COUNT(*) FROM public_books WHERE status = 'pending') AS pending,
        (SELECT COUNT(*) FROM reviews) AS reviews,
        (SELECT COUNT(*) FROM reports WHERE status = 'open') AS open_reports,
        (SELECT COALESCE(SUM(file_size), 0) FROM books) +
          (SELECT COALESCE(SUM(file_size), 0) FROM public_books WHERE status = 'approved') AS storage,
        (SELECT COUNT(*) FROM users WHERE created_at >= ?) AS new_users,
        (SELECT COUNT(DISTINCT user_id) FROM books WHERE last_read_at >= ?) AS active_readers`,
    )
    .bind(
      new Date(Date.now() - 7 * 86_400_000).toISOString(),
      new Date(Date.now() - 7 * 86_400_000).toISOString(),
    )
    .first<{
      users: number
      banned_users: number
      books: number
      public_books: number
      pending: number
      reviews: number
      open_reports: number
      storage: number
      new_users: number
      active_readers: number
    }>()

  const recent = await db
    .prepare(
      `SELECT * FROM public_books WHERE status IN ('pending', 'approved')
        ORDER BY created_at DESC LIMIT 5`,
    )
    .all<PublicBookRow>()

  const top = await db
    .prepare(
      `SELECT id, title, add_count, rating_sum, rating_count FROM public_books
        WHERE status = 'approved'
        ORDER BY add_count DESC, rating_count DESC, title ASC LIMIT 5`,
    )
    .all<{
      id: string
      title: string
      add_count: number
      rating_sum: number
      rating_count: number
    }>()

  const signupRows = await db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users
        WHERE created_at >= ? GROUP BY day ORDER BY day ASC`,
    )
    .bind(new Date(Date.now() - 6 * 86_400_000).toISOString())
    .all<{ day: string; n: number }>()

  // Always return a complete 7-day series so the chart has a stable baseline.
  const signupCounts = new Map(
    (signupRows.results ?? []).map((row) => [row.day, Number(row.n)]),
  )
  const signupsByDay = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(Date.now() - (6 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10)
    return { day, count: signupCounts.get(day) ?? 0 }
  })

  const body: AdminOverview = {
    users: Number(counts?.users ?? 0),
    bannedUsers: Number(counts?.banned_users ?? 0),
    books: Number(counts?.books ?? 0),
    publicBooks: Number(counts?.public_books ?? 0),
    pendingSubmissions: Number(counts?.pending ?? 0),
    reviews: Number(counts?.reviews ?? 0),
    openReports: Number(counts?.open_reports ?? 0),
    storageBytes: Number(counts?.storage ?? 0),
    newUsers7d: Number(counts?.new_users ?? 0),
    activeReaders7d: Number(counts?.active_readers ?? 0),
    recentSubmissions: (recent.results ?? []).map((row) =>
      toPublicBook(row, { includeModeration: true }),
    ),
    topBooks: (top.results ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      addCount: row.add_count,
      rating: row.rating_count > 0 ? row.rating_sum / row.rating_count : null,
    })),
    signupsByDay,
  }
  return c.json(body)
})

/* --------------------------------------------------------------- submissions */

admin.get('/submissions', async (c) => {
  const { page, pageSize, offset } = pageParams(c, 20)
  const filters: string[] = []
  const params: (string | number)[] = []

  const status = c.req.query('status')
  if (status && status !== 'all') {
    filters.push('pb.status = ?')
    params.push(status)
  } else {
    filters.push("pb.status != 'removed'")
  }

  const q = likeQuery(c.req.query('q'))
  if (q) {
    filters.push(
      "(pb.title LIKE ? ESCAPE '\\' OR COALESCE(pb.author, '') LIKE ? ESCAPE '\\')",
    )
    params.push(likePattern(q), likePattern(q))
  }

  const where = filters.join(' AND ')
  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM public_books pb WHERE ${where}`,
  )
    .bind(...params)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT pb.*,
       (SELECT COUNT(*) FROM books b WHERE b.public_book_id = pb.id) AS reader_count
       FROM public_books pb WHERE ${where}
      ORDER BY CASE pb.status WHEN 'pending' THEN 0 ELSE 1 END, pb.created_at DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(...params, pageSize, offset)
    .all<PublicBookRow>()

  const body: Page<PublicBook> = {
    items: (rows.results ?? []).map((row) =>
      toPublicBook(row, { includeModeration: true }),
    ),
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

async function loadSubmission(
  c: AppContext,
  id: string,
): Promise<PublicBookRow> {
  const row = await c.env.DB.prepare('SELECT * FROM public_books WHERE id = ?')
    .bind(id)
    .first<PublicBookRow>()
  if (!row) throw notFound('提交记录不存在')
  return row
}

admin.get('/submissions/:id/file', async (c) => {
  const row = await loadSubmission(c, c.req.param('id'))
  if (!row.file_key) throw notFound('文件已删除')
  return serveObject(c, row.file_key, {
    contentType: 'application/epub+zip',
    cacheControl: 'private, max-age=0',
    downloadName: `${row.title}.epub`,
  })
})

admin.get('/submissions/:id/cover', async (c) => {
  const row = await loadSubmission(c, c.req.param('id'))
  if (!row.cover_key) throw notFound('没有封面')
  return serveObject(c, row.cover_key, { cacheControl: 'private, max-age=0' })
})

admin.post('/submissions/:id/approve', async (c) => {
  assertSameOrigin(c)
  const admin_ = requireAdmin(c)
  const row = await loadSubmission(c, c.req.param('id'))
  if (row.status === 'approved') throw conflict('这本书已经通过审核')
  if (!row.file_key) throw conflict('源文件已删除，无法上架')

  const input = parseBody(adminSubmissionActionSchema, await readJson(c))
  const now = nowIso()
  await c.env.DB.prepare(
    `UPDATE public_books SET status = 'approved', published_at = ?, reviewed_at = ?,
       reviewer_id = ?, review_note = ? WHERE id = ?`,
  )
    .bind(now, now, admin_.id, input.note ?? null, row.id)
    .run()
  await audit(c, 'admin.approve', 'public_book', row.id, { note: input.note })

  const updated = await loadSubmission(c, row.id)
  return c.json({
    submission: toPublicBook(updated, { includeModeration: true }),
  })
})

admin.post('/submissions/:id/reject', async (c) => {
  assertSameOrigin(c)
  const admin_ = requireAdmin(c)
  const row = await loadSubmission(c, c.req.param('id'))
  if (row.status !== 'pending') throw conflict('只能审核待审核的提交')

  const input = parseBody(adminSubmissionActionSchema, await readJson(c))
  if (!input.note?.trim()) throw badRequest('请填写拒绝原因，方便作者修改')

  await c.env.DB.prepare(
    `UPDATE public_books SET status = 'rejected', reviewed_at = ?, reviewer_id = ?,
       review_note = ?, file_key = '', cover_key = NULL WHERE id = ?`,
  )
    .bind(nowIso(), admin_.id, input.note, row.id)
    .run()
  await deleteObjects(c, [row.file_key, row.cover_key])
  await audit(c, 'admin.reject', 'public_book', row.id, { note: input.note })

  const updated = await loadSubmission(c, row.id)
  return c.json({
    submission: toPublicBook(updated, { includeModeration: true }),
  })
})

admin.post('/submissions/:id/remove', async (c) => {
  assertSameOrigin(c)
  const admin_ = requireAdmin(c)
  const row = await loadSubmission(c, c.req.param('id'))
  if (row.status !== 'approved') throw badRequest('只有已上架的书可以下架')

  const input = parseBody(adminSubmissionActionSchema, await readJson(c))
  await c.env.DB.prepare(
    `UPDATE public_books SET status = 'removed', reviewed_at = ?, reviewer_id = ?,
       review_note = ? WHERE id = ?`,
  )
    .bind(nowIso(), admin_.id, input.note ?? '已下架', row.id)
    .run()
  // The file is intentionally kept: readers who already added it can keep reading.
  await audit(c, 'admin.remove', 'public_book', row.id, { note: input.note })

  const updated = await loadSubmission(c, row.id)
  return c.json({
    submission: toPublicBook(updated, { includeModeration: true }),
  })
})

admin.delete('/submissions/:id', async (c) => {
  assertSameOrigin(c)
  requireAdmin(c)
  const row = await loadSubmission(c, c.req.param('id'))

  const readers = await c.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM books WHERE public_book_id = ?',
  )
    .bind(row.id)
    .first<{ n: number }>()
  const removedBooks = Number(readers?.n ?? 0)

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM books WHERE public_book_id = ?').bind(row.id),
    c.env.DB.prepare(
      `DELETE FROM reports WHERE (target_type = 'public_book' AND target_id = ?)
         OR (target_type = 'review' AND target_id IN
              (SELECT id FROM reviews WHERE public_book_id = ?))`,
    ).bind(row.id, row.id),
    c.env.DB.prepare('DELETE FROM public_books WHERE id = ?').bind(row.id),
  ])

  await deleteObjects(c, [row.file_key, row.cover_key])
  await audit(c, 'admin.purge', 'public_book', row.id, {
    removedBooks,
    title: row.title,
  })
  return c.json({ ok: true, removedBooks })
})

/* --------------------------------------------------------------------- users */

admin.get('/users', async (c) => {
  const { page, pageSize, offset } = pageParams(c, 20)
  const filters = ['1 = 1']
  const params: string[] = []

  const q = likeQuery(c.req.query('q'))
  if (q) {
    filters.push("(u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')")
    params.push(likePattern(q), likePattern(q))
  }
  const status = c.req.query('status')
  if (status === 'active' || status === 'banned') {
    filters.push('u.status = ?')
    params.push(status)
  }

  const where = filters.join(' AND ')
  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM users u WHERE ${where}`,
  )
    .bind(...params)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT u.*,
       (SELECT COUNT(*) FROM books b WHERE b.user_id = u.id) AS book_count,
       (SELECT COUNT(*) FROM public_books pb WHERE pb.uploader_id = u.id) AS public_book_count
     FROM users u WHERE ${where}
     ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
  )
    .bind(...params, pageSize, offset)
    .all<UserRow & { book_count: number; public_book_count: number }>()

  const items: AdminUser[] = (rows.results ?? []).map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
    bookCount: Number(row.book_count ?? 0),
    publicBookCount: Number(row.public_book_count ?? 0),
  }))
  const body: Page<AdminUser> = {
    items,
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

admin.patch('/users/:id', async (c) => {
  assertSameOrigin(c)
  const admin_ = requireAdmin(c)
  const targetId = c.req.param('id')
  if (targetId === admin_.id) throw badRequest('不能修改自己的账号')

  const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(targetId)
    .first<UserRow>()
  if (!target) throw notFound('用户不存在')

  const input = parseBody(adminUserUpdateSchema, await readJson(c))
  const demotingAdmin = input.role === 'user' && target.role === 'admin'
  const banningAdmin = input.status === 'banned' && target.role === 'admin'
  if (demotingAdmin || banningAdmin) {
    const admins = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'",
    ).first<{ n: number }>()
    if (Number(admins?.n ?? 0) <= 1) throw forbidden('至少需要保留一名管理员')
  }

  const sets: string[] = []
  const params: (string | number)[] = []
  if (input.name !== undefined) {
    sets.push('name = ?')
    params.push(input.name)
  }
  if (input.role !== undefined) {
    sets.push('role = ?')
    params.push(input.role)
  }
  if (input.status !== undefined) {
    sets.push('status = ?')
    params.push(input.status)
  }
  sets.push('updated_at = ?')
  params.push(nowIso())
  params.push(target.id)

  await c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...params)
    .run()
  if (input.status === 'banned') await destroyAllSessions(c, target.id)
  await audit(c, 'admin.user.update', 'user', target.id, input)

  const updated = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(target.id)
    .first<UserRow>()
  return c.json({
    user: updated
      ? {
          id: updated.id,
          email: updated.email,
          name: updated.name,
          role: updated.role,
          status: updated.status,
          createdAt: updated.created_at,
          lastLoginAt: updated.last_login_at,
        }
      : null,
  })
})

admin.delete('/users/:id', async (c) => {
  assertSameOrigin(c)
  const admin_ = requireAdmin(c)
  const targetId = c.req.param('id')
  if (targetId === admin_.id) throw badRequest('不能删除自己的账号')

  const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(targetId)
    .first<UserRow>()
  if (!target) throw notFound('用户不存在')

  if (target.role === 'admin') {
    const admins = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'",
    ).first<{ n: number }>()
    if (Number(admins?.n ?? 0) <= 1) throw forbidden('至少需要保留一名管理员')
  }

  const books = await c.env.DB.prepare(
    'SELECT file_key, cover_key, shared FROM books WHERE user_id = ?',
  )
    .bind(target.id)
    .all<{ file_key: string; cover_key: string | null; shared: number }>()

  const publicBooks = await c.env.DB.prepare(
    'SELECT file_key, cover_key FROM public_books WHERE uploader_id = ?',
  )
    .bind(target.id)
    .all<{ file_key: string; cover_key: string | null }>()

  const shelf = await c.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM books WHERE public_book_id IN (SELECT id FROM public_books WHERE uploader_id = ?)',
  )
    .bind(target.id)
    .first<{ n: number }>()
  const removedBooks = Number(shelf?.n ?? 0)

  const keys: string[] = []
  for (const book of books.results ?? []) {
    if (!book.shared) {
      keys.push(book.file_key)
      if (book.cover_key) keys.push(book.cover_key)
    }
  }
  for (const row of publicBooks.results ?? []) {
    keys.push(row.file_key)
    if (row.cover_key) keys.push(row.cover_key)
  }

  await deleteObjects(c, keys)
  await c.env.DB.batch([
    c.env.DB.prepare(
      'DELETE FROM books WHERE public_book_id IN (SELECT id FROM public_books WHERE uploader_id = ?)',
    ).bind(target.id),
    c.env.DB.prepare(
      `DELETE FROM reports WHERE
        (target_type = 'public_book' AND target_id IN
          (SELECT id FROM public_books WHERE uploader_id = ?))
        OR (target_type = 'review' AND target_id IN
          (SELECT id FROM reviews WHERE public_book_id IN
            (SELECT id FROM public_books WHERE uploader_id = ?)))`,
    ).bind(target.id, target.id),
    c.env.DB.prepare('DELETE FROM public_books WHERE uploader_id = ?').bind(
      target.id,
    ),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(target.id),
  ])
  await audit(c, 'admin.user.delete', 'user', target.id, {
    email: target.email,
    removedFiles: keys.length,
    removedBooks,
  })
  return c.json({ ok: true, removedFiles: keys.length, removedBooks })
})

/* ------------------------------------------------------------------- reports */

async function targetLabel(
  c: AppContext,
  targetType: ReportRow['target_type'],
  targetId: string,
): Promise<string> {
  if (targetType === 'review') {
    const row = await c.env.DB.prepare(
      'SELECT content FROM reviews WHERE id = ?',
    )
      .bind(targetId)
      .first<{ content: string }>()
    return row ? `书评：${truncate(row.content, 60)}` : '书评（已删除）'
  }
  if (targetType === 'public_book') {
    const row = await c.env.DB.prepare(
      'SELECT title FROM public_books WHERE id = ?',
    )
      .bind(targetId)
      .first<{ title: string }>()
    return row ? `书籍：${row.title}` : '书籍（已删除）'
  }
  const row = await c.env.DB.prepare(
    'SELECT name, email FROM users WHERE id = ?',
  )
    .bind(targetId)
    .first<{ name: string; email: string }>()
  return row ? `用户：${row.name}（${row.email}）` : '用户（已删除）'
}

admin.get('/reports', async (c) => {
  const { page, pageSize, offset } = pageParams(c, 20)
  const status = c.req.query('status')
  const where = status && status !== 'all' ? 'WHERE status = ?' : 'WHERE 1 = 1'
  const params = status && status !== 'all' ? [status] : []

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM reports ${where}`,
  )
    .bind(...params)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT * FROM reports ${where}
      ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, created_at DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(...params, pageSize, offset)
    .all<ReportRow>()

  const items: Report[] = []
  for (const row of rows.results ?? []) {
    items.push({
      id: row.id,
      reporterId: row.reporter_id ?? '',
      reporterName: row.reporter_name ?? '已注销用户',
      targetType: row.target_type,
      targetId: row.target_id,
      targetLabel: await targetLabel(c, row.target_type, row.target_id),
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
      resolutionNote: row.resolution_note,
    })
  }

  const body: Page<Report> = {
    items,
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

admin.post('/reports/:id/resolve', async (c) => {
  assertSameOrigin(c)
  const admin_ = requireAdmin(c)
  const report = await c.env.DB.prepare('SELECT * FROM reports WHERE id = ?')
    .bind(c.req.param('id'))
    .first<ReportRow>()
  if (!report) throw notFound('举报不存在')
  if (report.status !== 'open') throw conflict('该举报已处理')

  const input = parseBody(resolveReportSchema, await readJson(c))
  const note = input.note?.trim() || null

  if (input.action === 'hide_review') {
    if (report.target_type !== 'review')
      throw badRequest('该举报不是针对书评的')
    const review = await c.env.DB.prepare('SELECT * FROM reviews WHERE id = ?')
      .bind(report.target_id)
      .first<{ id: string; public_book_id: string }>()
    if (review) {
      await c.env.DB.prepare(
        "UPDATE reviews SET status = 'hidden', updated_at = ? WHERE id = ?",
      )
        .bind(nowIso(), review.id)
        .run()
      await recomputeRating(c.env.DB, review.public_book_id)
    }
  }

  if (input.action === 'remove_book') {
    const publicBookId =
      report.target_type === 'public_book'
        ? report.target_id
        : report.target_type === 'review'
          ? (
              await c.env.DB.prepare(
                'SELECT public_book_id FROM reviews WHERE id = ?',
              )
                .bind(report.target_id)
                .first<{ public_book_id: string }>()
            )?.public_book_id
          : null
    if (!publicBookId) throw badRequest('无法定位要下架的书籍')
    await c.env.DB.prepare(
      `UPDATE public_books SET status = 'removed', reviewed_at = ?, reviewer_id = ?,
         review_note = ? WHERE id = ?`,
    )
      .bind(nowIso(), admin_.id, note ?? '因举报下架', publicBookId)
      .run()
  }

  if (input.action === 'ban_user') {
    let userId: string | null = null
    if (report.target_type === 'user') userId = report.target_id
    else if (report.target_type === 'review') {
      userId =
        (
          await c.env.DB.prepare('SELECT user_id FROM reviews WHERE id = ?')
            .bind(report.target_id)
            .first<{ user_id: string }>()
        )?.user_id ?? null
    } else {
      userId =
        (
          await c.env.DB.prepare(
            'SELECT uploader_id FROM public_books WHERE id = ?',
          )
            .bind(report.target_id)
            .first<{ uploader_id: string | null }>()
        )?.uploader_id ?? null
    }
    if (!userId) throw badRequest('无法定位要封禁的用户')
    await c.env.DB.prepare(
      "UPDATE users SET status = 'banned', updated_at = ? WHERE id = ?",
    )
      .bind(nowIso(), userId)
      .run()
    await destroyAllSessions(c, userId)
    await audit(c, 'admin.user.ban', 'user', userId, { reportId: report.id })
  }

  const nextStatus = input.action === 'dismiss' ? 'dismissed' : 'resolved'
  await c.env.DB.prepare(
    'UPDATE reports SET status = ?, resolved_at = ?, resolver_id = ?, resolution_note = ? WHERE id = ?',
  )
    .bind(nextStatus, nowIso(), admin_.id, note, report.id)
    .run()
  await audit(c, 'admin.report.resolve', 'report', report.id, {
    action: input.action,
  })

  return c.json({ ok: true, status: nextStatus })
})

/* --------------------------------------------------------------------- audit */

admin.get('/audit', async (c) => {
  const { page, pageSize, offset } = pageParams(c, 30)
  const totalRow = await c.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM audit_logs',
  ).first<{
    n: number
  }>()
  const rows = await c.env.DB.prepare(
    'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ? OFFSET ?',
  )
    .bind(pageSize, offset)
    .all<AuditRow>()

  const items: AuditEntry[] = (rows.results ?? []).map((row) => ({
    id: row.id,
    actorName: row.actor_name,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    meta: row.meta,
    createdAt: row.created_at,
  }))
  const body: Page<AuditEntry> = {
    items,
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

export default admin
