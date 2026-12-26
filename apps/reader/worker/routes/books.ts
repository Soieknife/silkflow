import { BOOK_STATUSES, LIMITS } from '@shared/constants'
import type { Bookmark, Page } from '@shared/types'
import { Hono } from 'hono'

import { runtimeConfig } from '../env'
import { audit } from '../lib/audit'
import { badRequest, conflict, notFound } from '../lib/errors'
import {
  assertSameOrigin,
  likeQuery,
  nowIso,
  pageParams,
  parseBody,
  readJson,
} from '../lib/http'
import { getLibrary, type LibraryHead } from '../lib/object-store'
import { toAnnotation, toBook } from '../lib/serialize'
import { requireUser } from '../lib/session'
import {
  copyObject,
  deleteObjectIfUnreferenced,
  deleteObjects,
  serveObject,
  sniffObject,
} from '../lib/storage'
import { likePattern } from '../lib/utils'
import {
  annotationSchema,
  annotationUpdateSchema,
  importBookSchema,
  bookmarkSchema,
  bookUpdateSchema,
  progressSchema,
} from '../lib/validate'
import type { AnnotationRow, AppContext, AppEnv, BookRow } from '../types'

const books = new Hono<AppEnv>()

const COVER_EXTS = ['jpg', 'png', 'webp', 'gif'] as const

function stagingKey(userId: string, uploadId: string, ext: string) {
  return `staging/${userId}/${uploadId}.${ext}`
}

function bookFileKey(userId: string, bookId: string) {
  return `users/${userId}/books/${bookId}.epub`
}

function directBookKey(userId: string, uploadId: string) {
  return `users/${userId}/books/${uploadId}.epub`
}

function directCoverKey(userId: string, uploadId: string, ext: string) {
  return `users/${userId}/covers/${uploadId}.${ext}`
}

/**
 * The direct-upload handshake only returns an opaque upload id, so the cover
 * key has to be recovered from the object store. Mirrors `moveCover`'s
 * extension probing (covers always carry the image extension in their key).
 */
async function resolveDirectCoverKey(
  c: AppContext,
  userId: string,
  uploadId: string,
): Promise<string | null> {
  const library = getLibrary(c.env)
  for (const ext of COVER_EXTS) {
    const key = directCoverKey(userId, uploadId, ext)
    if (await library.head(key)) return key
  }
  // Legacy extension-less direct uploads (before the extension was added).
  const legacy = `users/${userId}/covers/${uploadId}`
  return (await library.head(legacy)) ? legacy : null
}

function bookCoverKey(userId: string, bookId: string, ext: string) {
  return `users/${userId}/covers/${bookId}.${ext}`
}

async function loadOwnedBook(c: AppContext, bookId: string): Promise<BookRow> {
  const user = requireUser(c)
  const row = await c.env.DB.prepare(
    'SELECT * FROM books WHERE id = ? AND user_id = ?',
  )
    .bind(bookId, user.id)
    .first<BookRow>()
  if (!row) throw notFound('书架中没有这本书')
  return row
}

async function moveCover(
  c: AppContext,
  userId: string,
  uploadId: string,
  bookId: string,
): Promise<string | null> {
  for (const ext of COVER_EXTS) {
    const source = stagingKey(userId, uploadId, ext)
    const head = await getLibrary(c.env).head(source)
    if (!head) continue
    const config = runtimeConfig(c.env)
    if (head.size > config.maxCoverBytes) {
      await getLibrary(c.env).delete(source)
      throw badRequest('封面上传失败，请重新上传')
    }
    try {
      await sniffObject(c, source, 'image')
    } catch (error) {
      await getLibrary(c.env).delete(source)
      throw error
    }
    const destination = bookCoverKey(userId, bookId, ext)
    const copied = await copyObject(c, source, destination)
    if (!copied) return null
    await getLibrary(c.env).delete(source)
    return destination
  }
  return null
}

function checksumHex(head: LibraryHead): string | null {
  const md5 = head.checksums?.md5
  if (!md5) {
    const etag = head.etag?.replace(/^"|"$/g, '') ?? ''
    return /^[a-f0-9]{32}$/i.test(etag) ? etag : null
  }
  return [...new Uint8Array(md5)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

books.get('/', async (c) => {
  const user = requireUser(c)
  const { page, pageSize, offset } = pageParams(c, 60)

  const filters = ['b.user_id = ?']
  const params: (string | number)[] = [user.id]

  const status = c.req.query('status')
  if (status && (BOOK_STATUSES as readonly string[]).includes(status)) {
    filters.push('b.status = ?')
    params.push(status)
  }

  const q = likeQuery(c.req.query('q'))
  if (q) {
    filters.push(
      "(b.title LIKE ? ESCAPE '\\' OR COALESCE(b.author, '') LIKE ? ESCAPE '\\')",
    )
    params.push(likePattern(q), likePattern(q))
  }

  const sortKey = c.req.query('sort')
  const orderBy =
    sortKey === 'title'
      ? 'b.title COLLATE NOCASE ASC'
      : sortKey === 'added'
        ? 'b.added_at DESC'
        : 'COALESCE(b.last_read_at, b.added_at) DESC'

  const where = filters.join(' AND ')

  const totalRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM books b WHERE ${where}`,
  )
    .bind(...params)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT b.*, (SELECT COUNT(*) FROM bookmarks bm WHERE bm.book_id = b.id) AS bookmark_count
       FROM books b
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?`,
  )
    .bind(...params, pageSize, offset)
    .all<BookRow>()

  const body: Page<ReturnType<typeof toBook>> = {
    items: (rows.results ?? []).map(toBook),
    total: Number(totalRow?.n ?? 0),
    page,
    pageSize,
  }
  return c.json(body)
})

books.post('/', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const input = parseBody(importBookSchema, await readJson(c))
  const config = runtimeConfig(c.env)

  const library = getLibrary(c.env)
  const direct = Boolean(library.presignPut)
  const bookId = crypto.randomUUID()

  let source: string
  let fileKey: string
  let head: LibraryHead

  if (direct) {
    // Browser uploaded straight to OSS. Reuse that object as the book file;
    // touching OSS from a cross-border Worker for HEAD/copy is unreliable.
    source = directBookKey(user.id, input.uploadId)
    fileKey = source
    const declared = Number(input.fileSize ?? 0)
    if (!declared) throw badRequest('上传信息不完整，请重新上传文件')
    head = { size: declared } as LibraryHead
  } else {
    source = stagingKey(user.id, input.uploadId, 'epub')
    const stagedHead = await library.head(source)
    if (!stagedHead) throw badRequest('上传已过期，请重新上传文件')
    head = stagedHead
    fileKey = bookFileKey(user.id, bookId)
  }

  if (head.size > config.maxUploadBytes) {
    await library.delete(source)
    throw badRequest('电子书超过大小限制，请重新上传')
  }
  if (!direct) {
    try {
      await sniffObject(c, source, 'epub')
    } catch (error) {
      await library.delete(source)
      throw error
    }
  }

  const usage = await c.env.DB.prepare(
    'SELECT COALESCE(SUM(file_size), 0) AS bytes FROM books WHERE user_id = ?',
  )
    .bind(user.id)
    .first<{ bytes: number }>()
  if (Number(usage?.bytes ?? 0) + head.size > config.maxStorageBytes) {
    throw conflict(
      `存储空间不足（上限 ${Math.round(config.maxStorageBytes / 1024 / 1024 / 1024)} GB），请先删除一些书`,
    )
  }

  if (!direct) {
    const copied = await copyObject(c, source, fileKey, 'application/epub+zip')
    if (!copied) throw badRequest('上传已过期，请重新上传文件')
  }

  let coverKey: string | null = null
  if (input.coverUploadId) {
    if (direct) {
      coverKey = await resolveDirectCoverKey(c, user.id, input.coverUploadId)
    } else {
      coverKey = await moveCover(c, user.id, input.coverUploadId, bookId)
    }
  }

  const now = nowIso()
  try {
    await c.env.DB.prepare(
      `INSERT INTO books (id, user_id, title, author, file_key, file_size, cover_key, content_hash,
                          status, progress, cfi, added_at, updated_at, last_read_at, source, shared)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, NULL, 'upload', 0)`,
    )
      .bind(
        bookId,
        user.id,
        input.title,
        input.author?.trim() || null,
        fileKey,
        head.size,
        coverKey,
        checksumHex(head),
        input.status ?? 'unread',
        now,
        now,
      )
      .run()
  } catch (error) {
    console.error('create book failed', error)
    await deleteObjects(c, [fileKey, coverKey, source])
    throw badRequest('创建书籍失败，请重试')
  }

  if (!direct) await library.delete(source)
  await audit(c, 'book.create', 'book', bookId, {
    size: head.size,
    source: 'upload',
  })

  const row = await c.env.DB.prepare('SELECT * FROM books WHERE id = ?')
    .bind(bookId)
    .first<BookRow>()
  return c.json({ book: row ? toBook(row) : null }, 201)
})

books.get('/:id', async (c) => {
  const row = await loadOwnedBook(c, c.req.param('id'))
  return c.json({ book: toBook(row) })
})

books.patch('/:id', async (c) => {
  assertSameOrigin(c)
  const row = await loadOwnedBook(c, c.req.param('id'))
  const input = parseBody(bookUpdateSchema, await readJson(c))

  const sets: string[] = []
  const params: (string | number | null)[] = []
  if (input.title !== undefined) {
    sets.push('title = ?')
    params.push(input.title)
  }
  if (input.author !== undefined) {
    sets.push('author = ?')
    params.push(input.author?.trim() || null)
  }
  if (input.status !== undefined) {
    sets.push('status = ?')
    params.push(input.status)
    if (input.status === 'finished') {
      sets.push('progress = 1', 'finished_at = COALESCE(finished_at, ?)')
      params.push(nowIso())
    } else {
      sets.push('finished_at = NULL')
      if (input.status === 'unread') sets.push('progress = 0', 'cfi = NULL')
    }
  }
  sets.push('updated_at = ?')
  params.push(nowIso())
  params.push(row.id)

  await c.env.DB.prepare(
    `UPDATE books SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`,
  )
    .bind(...params, row.user_id)
    .run()

  const updated = await c.env.DB.prepare('SELECT * FROM books WHERE id = ?')
    .bind(row.id)
    .first<BookRow>()
  return c.json({ book: updated ? toBook(updated) : null })
})

books.patch('/:id/progress', async (c) => {
  assertSameOrigin(c)
  const row = await loadOwnedBook(c, c.req.param('id'))
  const input = parseBody(progressSchema, await readJson(c))
  const now = nowIso()
  const finished = input.percentage >= 0.995

  await c.env.DB.prepare(
    `UPDATE books SET
       cfi = ?,
       progress = ?,
       last_read_at = ?,
       updated_at = ?,
       status = CASE
         WHEN ? = 1 AND status != 'finished' THEN 'finished'
         WHEN ? = 0 AND status = 'unread' THEN 'reading'
         ELSE status
       END,
       finished_at = CASE WHEN ? = 1 AND finished_at IS NULL THEN ? ELSE finished_at END
     WHERE id = ? AND user_id = ?`,
  )
    .bind(
      input.cfi,
      input.percentage,
      now,
      now,
      finished ? 1 : 0,
      finished ? 1 : 0,
      finished ? 1 : 0,
      now,
      row.id,
      row.user_id,
    )
    .run()

  return c.json({
    ok: true,
    status: finished
      ? 'finished'
      : row.status === 'unread'
        ? 'reading'
        : row.status,
    progress: input.percentage,
    lastReadAt: now,
  })
})

books.delete('/:id', async (c) => {
  assertSameOrigin(c)
  const row = await loadOwnedBook(c, c.req.param('id'))

  await c.env.DB.prepare('DELETE FROM books WHERE id = ? AND user_id = ?')
    .bind(row.id, row.user_id)
    .run()

  if (!row.shared) {
    await deleteObjectIfUnreferenced(c, row.file_key)
    await deleteObjectIfUnreferenced(c, row.cover_key)
  }
  await audit(c, 'book.delete', 'book', row.id)
  return c.json({ ok: true })
})

books.get('/:id/file', async (c) => {
  const user = requireUser(c)
  const row = await c.env.DB.prepare('SELECT * FROM books WHERE id = ?')
    .bind(c.req.param('id'))
    .first<BookRow>()
  if (!row || (row.user_id !== user.id && user.role !== 'admin')) {
    throw notFound('书籍不存在')
  }

  const download = c.req.query('download')
  return serveObject(c, row.file_key, {
    contentType: 'application/epub+zip',
    cacheControl: 'private, max-age=86400, immutable',
    downloadName: download ? `${row.title}.epub` : undefined,
  })
})

books.get('/:id/cover', async (c) => {
  const user = requireUser(c)
  const row = await c.env.DB.prepare('SELECT * FROM books WHERE id = ?')
    .bind(c.req.param('id'))
    .first<BookRow>()
  if (!row || (row.user_id !== user.id && user.role !== 'admin')) {
    throw notFound('书籍不存在')
  }
  if (!row.cover_key) throw notFound('这本书没有封面')

  return serveObject(c, row.cover_key, {
    cacheControl: 'private, max-age=86400, immutable',
  })
})

books.get('/:id/bookmarks', async (c) => {
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)

  const rows = await c.env.DB.prepare(
    `SELECT id, book_id, cfi, label, percentage, created_at
       FROM bookmarks WHERE book_id = ? AND user_id = ?
      ORDER BY percentage ASC, created_at ASC`,
  )
    .bind(bookId, user.id)
    .all<{
      id: string
      book_id: string
      cfi: string
      label: string
      percentage: number
      created_at: string
    }>()

  const items: Bookmark[] = (rows.results ?? []).map((row) => ({
    id: row.id,
    bookId: row.book_id,
    cfi: row.cfi,
    label: row.label,
    percentage: Number(row.percentage),
    createdAt: row.created_at,
  }))
  return c.json({ items })
})

books.post('/:id/bookmarks', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)
  const input = parseBody(bookmarkSchema, await readJson(c))

  const existing = await c.env.DB.prepare(
    'SELECT id FROM bookmarks WHERE book_id = ? AND cfi = ?',
  )
    .bind(bookId, input.cfi)
    .first<{ id: string }>()
  if (existing) throw conflict('这个位置已经添加过书签')

  const id = crypto.randomUUID()
  const createdAt = nowIso()
  await c.env.DB.prepare(
    `INSERT INTO bookmarks (id, book_id, user_id, cfi, label, percentage, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      bookId,
      user.id,
      input.cfi,
      input.label.slice(0, LIMITS.tagLength * 8),
      input.percentage,
      createdAt,
    )
    .run()

  const bookmark: Bookmark = {
    id,
    bookId,
    cfi: input.cfi,
    label: input.label,
    percentage: input.percentage,
    createdAt,
  }
  return c.json({ bookmark }, 201)
})

books.delete('/:id/bookmarks/:bookmarkId', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)

  await c.env.DB.prepare(
    'DELETE FROM bookmarks WHERE id = ? AND book_id = ? AND user_id = ?',
  )
    .bind(c.req.param('bookmarkId'), bookId, user.id)
    .run()
  return c.json({ ok: true })
})

/* ------------------------------------------------------------- annotations */

books.get('/:id/annotations', async (c) => {
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)

  const rows = await c.env.DB.prepare(
    `SELECT * FROM annotations WHERE book_id = ? AND user_id = ?
      ORDER BY created_at ASC`,
  )
    .bind(bookId, user.id)
    .all<AnnotationRow>()

  return c.json({ items: (rows.results ?? []).map(toAnnotation) })
})

books.post('/:id/annotations', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)
  const input = parseBody(annotationSchema, await readJson(c))

  const existing = await c.env.DB.prepare(
    'SELECT * FROM annotations WHERE book_id = ? AND cfi = ?',
  )
    .bind(bookId, input.cfi)
    .first<AnnotationRow>()

  const now = nowIso()
  if (existing) {
    await c.env.DB.prepare(
      `UPDATE annotations SET type = ?, color = ?, text = ?, note = ?, updated_at = ?
        WHERE id = ? AND user_id = ?`,
    )
      .bind(
        input.type,
        input.color,
        input.text,
        input.note ?? null,
        now,
        existing.id,
        user.id,
      )
      .run()
    const updated = await c.env.DB.prepare(
      'SELECT * FROM annotations WHERE id = ?',
    )
      .bind(existing.id)
      .first<AnnotationRow>()
    return c.json({ annotation: updated ? toAnnotation(updated) : null })
  }

  const id = crypto.randomUUID()
  await c.env.DB.prepare(
    `INSERT INTO annotations (id, book_id, user_id, cfi, type, color, text, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      bookId,
      user.id,
      input.cfi,
      input.type,
      input.color,
      input.text,
      input.note ?? null,
      now,
      now,
    )
    .run()

  const saved = await c.env.DB.prepare('SELECT * FROM annotations WHERE id = ?')
    .bind(id)
    .first<AnnotationRow>()
  return c.json({ annotation: saved ? toAnnotation(saved) : null }, 201)
})

books.patch('/:id/annotations/:annotationId', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)
  const input = parseBody(annotationUpdateSchema, await readJson(c))

  const sets: string[] = []
  const params: (string | number | null)[] = []
  if (input.color !== undefined) {
    sets.push('color = ?')
    params.push(input.color)
  }
  if (input.note !== undefined) {
    sets.push('note = ?')
    params.push(input.note)
  }
  sets.push('updated_at = ?')
  params.push(nowIso())
  params.push(c.req.param('annotationId'))
  params.push(bookId)
  params.push(user.id)

  await c.env.DB.prepare(
    `UPDATE annotations SET ${sets.join(', ')}
      WHERE id = ? AND book_id = ? AND user_id = ?`,
  )
    .bind(...params)
    .run()

  const saved = await c.env.DB.prepare('SELECT * FROM annotations WHERE id = ?')
    .bind(c.req.param('annotationId'))
    .first<AnnotationRow>()
  return c.json({ annotation: saved ? toAnnotation(saved) : null })
})

books.delete('/:id/annotations/:annotationId', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const bookId = c.req.param('id')
  await loadOwnedBook(c, bookId)

  await c.env.DB.prepare(
    'DELETE FROM annotations WHERE id = ? AND book_id = ? AND user_id = ?',
  )
    .bind(c.req.param('annotationId'), bookId, user.id)
    .run()
  return c.json({ ok: true })
})

export default books
