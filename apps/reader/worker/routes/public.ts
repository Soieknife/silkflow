import { LIMITS, PUBLIC_SORTS } from '@shared/constants'
import type {
  Book,
  Page,
  PublicBook,
  PublicBookDetail,
  Review,
  ReviewSummary,
} from '@shared/types'
import { Hono } from 'hono'

import { audit } from '../lib/audit'
import { conflict, notFound, forbidden } from '../lib/errors'
import {
  assertSameOrigin,
  likeQuery,
  nowIso,
  pageParams,
  parseBody,
  readJson,
} from '../lib/http'
import { enforceRateLimit } from '../lib/rate'
import { recomputeRating, emptySummary } from '../lib/reviews'
import { toBook, toPublicBook, toReview } from '../lib/serialize'
import { requireUser } from '../lib/session'
import { serveObject } from '../lib/storage'
import { likePattern } from '../lib/utils'
import { reviewSchema } from '../lib/validate'
import type {
  AppContext,
  AppEnv,
  BookRow,
  PublicBookRow,
  ReviewRow,
} from '../types'

const publicLibrary = new Hono<AppEnv>()

async function findPublicBook(
  c: AppContext,
  id: string,
): Promise<PublicBookRow> {
  const row = await c.env.DB.prepare('SELECT * FROM public_books WHERE id = ?')
    .bind(id)
    .first<PublicBookRow>()
  if (!row) throw notFound('这本书不在公共书库中')
  return row
}

async function canView(c: AppContext, row: PublicBookRow): Promise<boolean> {
  if (row.status === 'approved') return true
  const user = c.get('user')
  return Boolean(user && (user.role === 'admin' || row.uploader_id === user.id))
}

publicLibrary.get('/', async (c) => {
  const { page, pageSize, offset } = pageParams(c, 24)

  const filters = ["pb.status = 'approved'"]
  const params: (string | number)[] = []

  const q = likeQuery(c.req.query('q'))
  if (q) {
    filters.push(
      "(pb.title LIKE ? ESCAPE '\\' OR COALESCE(pb.author, '') LIKE ? ESCAPE '\\')",
    )
    params.push(likePattern(q), likePattern(q))
  }
  const category = c.req.query('category')
  if (category) {
    filters.push('pb.category = ?')
    params.push(category)
  }
  const language = c.req.query('language')
  if (language) {
    filters.push('pb.language = ?')
    params.push(language)
  }

  const sort = c.req.query('sort')
  const validSort = PUBLIC_SORTS.some((item) => item.value === sort)
    ? sort
    : 'new'
  const orderBy =
    validSort === 'popular'
      ? 'pb.add_count DESC, pb.published_at DESC'
      : validSort === 'rating'
        ? '(CASE WHEN pb.rating_count = 0 THEN 0 ELSE pb.rating_sum * 1.0 / pb.rating_count END) DESC, pb.rating_count DESC'
        : 'pb.published_at DESC'

  const where = filters.join(' AND ')

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM public_books pb WHERE ${where}`,
  )
    .bind(...params)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT pb.* FROM public_books pb
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?`,
  )
    .bind(...params, pageSize, offset)
    .all<PublicBookRow>()

  const body: Page<PublicBook> = {
    items: (rows.results ?? []).map((row) => toPublicBook(row)),
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

publicLibrary.get('/:id', async (c) => {
  const user = c.get('user')
  const row = await findPublicBook(c, c.req.param('id'))
  if (!(await canView(c, row))) throw notFound('这本书不在公共书库中')

  const myBook = user
    ? await c.env.DB.prepare(
        'SELECT id FROM books WHERE user_id = ? AND public_book_id = ?',
      )
        .bind(user.id, row.id)
        .first<{ id: string }>()
    : undefined

  const myReview = user
    ? await c.env.DB.prepare(
        `SELECT r.*, u.name AS user_name FROM reviews r
           JOIN users u ON u.id = r.user_id
          WHERE r.public_book_id = ? AND r.user_id = ?`,
      )
        .bind(row.id, user.id)
        .first<ReviewRow>()
    : undefined

  const distributionRows = await c.env.DB.prepare(
    `SELECT rating, COUNT(*) AS n FROM reviews
      WHERE public_book_id = ? AND status = 'visible' GROUP BY rating`,
  )
    .bind(row.id)
    .all<{ rating: number; n: number }>()

  const summary: ReviewSummary = emptySummary()
  for (const item of distributionRows.results ?? []) {
    summary.distribution[String(item.rating) as '1' | '2' | '3' | '4' | '5'] =
      Number(item.n)
    summary.count += Number(item.n)
  }
  summary.rating =
    summary.count > 0 ? row.rating_sum / row.rating_count || null : null

  if (row.status === 'approved' && user?.id !== row.uploader_id) {
    c.executionCtx.waitUntil(
      c.env.DB.prepare(
        'UPDATE public_books SET view_count = view_count + 1 WHERE id = ?',
      )
        .bind(row.id)
        .run()
        .catch(() => undefined),
    )
  }

  const detail: PublicBookDetail = {
    ...toPublicBook({ ...row, my_book_id: myBook?.id ?? null }),
    myReview: myReview ? toReview(myReview, user?.id ?? null) : null,
    summary,
  }
  return c.json(detail)
})

publicLibrary.get('/:id/cover', async (c) => {
  const row = await findPublicBook(c, c.req.param('id'))
  if (!(await canView(c, row))) throw notFound('封面不存在')
  if (!row.cover_key) throw notFound('这本书没有封面')
  return serveObject(c, row.cover_key, {
    cacheControl:
      row.status === 'approved'
        ? 'public, max-age=86400, immutable'
        : 'private, max-age=0, must-revalidate',
  })
})

publicLibrary.get('/:id/file', async (c) => {
  // EPUB files must never be downloadable without an account, even when the
  // catalog entry is public. Cover images stay public for the shelf cards.
  requireUser(c)
  const row = await findPublicBook(c, c.req.param('id'))
  if (!(await canView(c, row))) throw notFound('文件不存在')
  const download = c.req.query('download')
  return serveObject(c, row.file_key, {
    contentType: 'application/epub+zip',
    // Downloads are account-gated; never let a logged-out browser reuse a
    // cached copy from a previous session.
    cacheControl: 'private, no-store',
    downloadName: download ? `${row.title}.epub` : undefined,
  })
})

/** Adds a public book into the caller's library (idempotent). */
publicLibrary.post('/:id/add', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const row = await findPublicBook(c, c.req.param('id'))
  if (row.status !== 'approved') throw notFound('这本书不在公共书库中')

  const existing = await c.env.DB.prepare(
    'SELECT * FROM books WHERE user_id = ? AND public_book_id = ?',
  )
    .bind(user.id, row.id)
    .first<BookRow>()
  if (existing) {
    const body: { book: Book; created: boolean } = {
      book: toBook(existing),
      created: false,
    }
    return c.json(body)
  }

  const bookId = crypto.randomUUID()
  const now = nowIso()
  try {
    await c.env.DB.prepare(
      `INSERT INTO books (id, user_id, title, author, file_key, file_size, cover_key, content_hash,
                          status, progress, cfi, added_at, updated_at, last_read_at, source, public_book_id, shared)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unread', 0, NULL, ?, ?, NULL, 'public', ?, 1)`,
    )
      .bind(
        bookId,
        user.id,
        row.title,
        row.author,
        row.file_key,
        row.file_size,
        row.cover_key,
        row.content_hash,
        now,
        now,
        row.id,
      )
      .run()
  } catch (error) {
    console.error('add to library failed', error)
    const raced = await c.env.DB.prepare(
      'SELECT * FROM books WHERE user_id = ? AND public_book_id = ?',
    )
      .bind(user.id, row.id)
      .first<BookRow>()
    if (raced) {
      const body: { book: Book; created: boolean } = {
        book: toBook(raced),
        created: false,
      }
      return c.json(body)
    }
    throw conflict('加入书架失败，请重试')
  }

  await c.env.DB.prepare(
    'UPDATE public_books SET add_count = add_count + 1 WHERE id = ?',
  )
    .bind(row.id)
    .run()
  await audit(c, 'public.add', 'public_book', row.id, { bookId })

  const created = await c.env.DB.prepare('SELECT * FROM books WHERE id = ?')
    .bind(bookId)
    .first<BookRow>()
  const body: { book: Book | null; created: boolean } = {
    book: created ? toBook(created) : null,
    created: true,
  }
  return c.json(body, 201)
})

publicLibrary.get('/:id/reviews', async (c) => {
  const user = c.get('user')
  const row = await findPublicBook(c, c.req.param('id'))
  if (!(await canView(c, row))) throw notFound('这本书不在公共书库中')

  const { page, pageSize, offset } = pageParams(c, 10)
  const viewerId = user?.id ?? ''

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM reviews WHERE public_book_id = ? AND (status = 'visible' OR user_id = ?)`,
  )
    .bind(row.id, viewerId)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT r.*, u.name AS user_name FROM reviews r
       JOIN users u ON u.id = r.user_id
      WHERE r.public_book_id = ? AND (r.status = 'visible' OR r.user_id = ?)
      ORDER BY r.created_at DESC
      LIMIT ? OFFSET ?`,
  )
    .bind(row.id, viewerId, pageSize, offset)
    .all<ReviewRow>()

  const body: Page<Review> = {
    items: (rows.results ?? []).map((review) =>
      toReview(review, viewerId || null),
    ),
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

publicLibrary.post('/:id/reviews', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const row = await findPublicBook(c, c.req.param('id'))
  if (!(await canView(c, row)) || row.status !== 'approved') {
    throw forbidden('只能评价公共书库中的书')
  }
  await enforceRateLimit(c, {
    key: 'review:create',
    limit: LIMITS.reviewsPerHour,
    windowSeconds: 3600,
    identifier: user.id,
    message: '发表书评过于频繁，请稍后再试',
  })

  const input = parseBody(reviewSchema, await readJson(c))
  const existing = await c.env.DB.prepare(
    'SELECT id FROM reviews WHERE public_book_id = ? AND user_id = ?',
  )
    .bind(row.id, user.id)
    .first<{ id: string }>()
  if (existing) throw conflict('你已经评价过这本书，可以编辑原有书评')

  const id = crypto.randomUUID()
  const now = nowIso()
  await c.env.DB.prepare(
    `INSERT INTO reviews (id, public_book_id, user_id, rating, content, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'visible', ?, ?)`,
  )
    .bind(id, row.id, user.id, input.rating, input.content, now, now)
    .run()
  await recomputeRating(c.env.DB, row.id)
  await audit(c, 'review.create', 'review', id, {
    publicBookId: row.id,
    rating: input.rating,
  })

  const saved = await c.env.DB.prepare(
    `SELECT r.*, u.name AS user_name FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.id = ?`,
  )
    .bind(id)
    .first<ReviewRow>()
  return c.json({ review: saved ? toReview(saved, user.id) : null }, 201)
})

export default publicLibrary
