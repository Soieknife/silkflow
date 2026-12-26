import type { Page, PublicBook } from '@shared/types'
import { Hono } from 'hono'

import { audit } from '../lib/audit'
import { badRequest, conflict, notFound } from '../lib/errors'
import {
  assertSameOrigin,
  nowIso,
  pageParams,
  parseBody,
  readJson,
} from '../lib/http'
import { enforceRateLimit } from '../lib/rate'
import { toPublicBook } from '../lib/serialize'
import { requireUser } from '../lib/session'
import {
  copyObject,
  deleteObjects,
  imageExt,
  sniffObject,
} from '../lib/storage'
import { submitPublicSchema } from '../lib/validate'
import type { AppEnv, BookRow, PublicBookRow } from '../types'

const submissions = new Hono<AppEnv>()

function publicFileKey(publicBookId: string) {
  return `public/${publicBookId}.epub`
}

function publicCoverKey(publicBookId: string, ext: string) {
  return `public/${publicBookId}-cover.${ext}`
}

export function coverExt(key: string | null): string | null {
  if (!key) return null
  const match = /\.(jpg|png|webp|gif)$/i.exec(key)
  return match?.[1]?.toLowerCase() ?? null
}

/** Submit a library book for public review. Copies the file into public storage. */
submissions.post('/', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  await enforceRateLimit(c, {
    key: 'submission:create',
    limit: 10,
    windowSeconds: 3600,
    identifier: user.id,
    message: '提交过于频繁，请稍后再试',
  })

  const input = parseBody(submitPublicSchema, await readJson(c))
  const book = await c.env.DB.prepare(
    'SELECT * FROM books WHERE id = ? AND user_id = ?',
  )
    .bind(input.bookId, user.id)
    .first<BookRow>()
  if (!book) throw notFound('书架中没有这本书')

  if (book.public_book_id) {
    const active = await c.env.DB.prepare(
      "SELECT status FROM public_books WHERE id = ? AND status IN ('pending', 'approved')",
    )
      .bind(book.public_book_id)
      .first<{ status: string }>()
    if (active) {
      throw conflict(
        active.status === 'pending'
          ? '这本书正在审核中，请耐心等待'
          : '这本书已在公共书库中',
      )
    }
  }

  if (book.content_hash) {
    const duplicate = await c.env.DB.prepare(
      "SELECT id FROM public_books WHERE content_hash = ? AND status IN ('pending', 'approved') LIMIT 1",
    )
      .bind(book.content_hash)
      .first<{ id: string }>()
    if (duplicate) throw conflict('公共书库中已经存在相同文件，无需重复收录')
  }

  const publicBookId = crypto.randomUUID()
  const fileKey = publicFileKey(publicBookId)
  const copied = await copyObject(
    c,
    book.file_key,
    fileKey,
    'application/epub+zip',
  )
  if (!copied) throw badRequest('书籍文件丢失，请重新上传')

  let coverKey: string | null = null
  if (book.cover_key) {
    let ext = coverExt(book.cover_key)
    if (!ext) {
      // Older direct uploads stored the cover without an extension in its key.
      const mime = await sniffObject(c, book.cover_key, 'image')
      ext = mime ? imageExt(mime) : null
    }
    if (ext) {
      const destination = publicCoverKey(publicBookId, ext)
      const ok = await copyObject(c, book.cover_key, destination)
      if (ok) coverKey = destination
    }
  }

  const now = nowIso()
  try {
    await c.env.DB.prepare(
      `INSERT INTO public_books (id, title, author, description, category, language, tags, cover_key, file_key,
                                 file_size, content_hash, uploader_id, uploader_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    )
      .bind(
        publicBookId,
        book.title,
        book.author,
        input.description,
        input.category,
        input.language,
        JSON.stringify(input.tags),
        coverKey,
        fileKey,
        book.file_size,
        book.content_hash,
        user.id,
        user.name,
        now,
      )
      .run()
  } catch (error) {
    console.error('submission failed', error)
    await deleteObjects(c, [fileKey, coverKey])
    throw badRequest('提交失败，请稍后重试')
  }

  await c.env.DB.prepare(
    'UPDATE books SET public_book_id = ?, updated_at = ? WHERE id = ?',
  )
    .bind(publicBookId, now, book.id)
    .run()
  await audit(c, 'public.submit', 'public_book', publicBookId, {
    bookId: book.id,
  })

  const row = await c.env.DB.prepare('SELECT * FROM public_books WHERE id = ?')
    .bind(publicBookId)
    .first<PublicBookRow>()
  return c.json(
    { submission: row ? toPublicBook(row, { includeModeration: true }) : null },
    201,
  )
})

submissions.get('/mine', async (c) => {
  const user = requireUser(c)
  const { page, pageSize, offset } = pageParams(c, 20)

  const totalRow = await c.env.DB.prepare(
    'SELECT COUNT(*) AS n FROM public_books WHERE uploader_id = ?',
  )
    .bind(user.id)
    .first<{ n: number }>()

  const rows = await c.env.DB.prepare(
    `SELECT * FROM public_books WHERE uploader_id = ?
      ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  )
    .bind(user.id, pageSize, offset)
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

/** Withdraw a submission that is still pending. */
submissions.delete('/:id', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  const row = await c.env.DB.prepare('SELECT * FROM public_books WHERE id = ?')
    .bind(c.req.param('id'))
    .first<PublicBookRow>()
  if (!row) throw notFound('提交记录不存在')
  if (row.uploader_id !== user.id) throw badRequest('只能撤回自己的提交')
  if (row.status !== 'pending') throw badRequest('只有审核中的提交可以撤回')

  await c.env.DB.prepare('DELETE FROM public_books WHERE id = ?')
    .bind(row.id)
    .run()
  await c.env.DB.prepare(
    'UPDATE books SET public_book_id = NULL WHERE user_id = ? AND public_book_id = ?',
  )
    .bind(user.id, row.id)
    .run()
  await deleteObjects(c, [row.file_key, row.cover_key])
  await audit(c, 'public.withdraw', 'public_book', row.id, {
    size: row.file_size,
  })
  return c.json({ ok: true })
})

export default submissions
