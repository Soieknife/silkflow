import { describe, expect, it } from 'vitest'

import {
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../../worker/lib/password'
import { toBook, toPublicBook, toReview } from '../../worker/lib/serialize'
import {
  isEpubZip,
  isZip,
  likePattern,
  parseTags,
  safeJsonParse,
} from '../../worker/lib/utils'
import {
  bookmarkSchema,
  importBookSchema,
  progressSchema,
  reportSchema,
  signupSchema,
  submitPublicSchema,
} from '../../worker/lib/validate'
import { coverExt } from '../../worker/routes/submissions'
import { directKey } from '../../worker/routes/uploads'

describe('password hashing', () => {
  it('verifies a correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('silkflow123')
    expect(hash.startsWith('pbkdf2$1$100000$')).toBe(true)
    await expect(verifyPassword('silkflow123', hash)).resolves.toBe(true)
    await expect(verifyPassword('silkflow124', hash)).resolves.toBe(false)
  })

  it('uses a fresh salt for every hash', async () => {
    const [a, b] = await Promise.all([
      hashPassword('same-password'),
      hashPassword('same-password'),
    ])
    expect(a).not.toBe(b)
  })

  it('accepts hashes created with a lower iteration count', async () => {
    // A hash produced with a lower iteration count must keep working.
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('legacy-password'),
      'PBKDF2',
      false,
      ['deriveBits'],
    )
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 50_000, hash: 'SHA-256' },
      key,
      256,
    )
    const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
    const legacy = `pbkdf2$1$50000$${base64(salt)}$${base64(new Uint8Array(bits))}`

    await expect(verifyPassword('legacy-password', legacy)).resolves.toBe(true)
    await expect(verifyPassword('wrong-password', legacy)).resolves.toBe(false)
    await expect(verifyPassword('anything', 'garbage')).resolves.toBe(false)
  })

  it('derives stable SHA-256 digests', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('request validation', () => {
  it('rejects weak signup input', () => {
    expect(
      signupSchema.safeParse({
        email: 'not-an-email',
        password: '123',
        name: '',
      }).success,
    ).toBe(false)
    expect(
      signupSchema.safeParse({
        email: 'Reader@Example.com ',
        password: 'silkflow123',
        name: '读者',
      }),
    ).toMatchObject({ success: true, data: { email: 'reader@example.com' } })
  })

  it('allows an empty public description but caps its length', () => {
    const base = {
      bookId: 'a3a3a3a3-1111-4222-8333-444455556666',
      category: 'literature',
      language: 'zh',
      tags: [],
    }
    expect(
      submitPublicSchema.safeParse({ ...base, description: '' }).success,
    ).toBe(true)
    expect(
      submitPublicSchema.safeParse({
        ...base,
        description: '这是一段简介。',
      }).success,
    ).toBe(true)
    expect(
      submitPublicSchema.safeParse({
        ...base,
        description: 'x'.repeat(5000),
      }).success,
    ).toBe(false)
  })

  it('validates imports, progress, bookmarks and reports', () => {
    expect(
      importBookSchema.safeParse({ uploadId: 'nope', title: '' }).success,
    ).toBe(false)
    expect(
      importBookSchema.safeParse({
        uploadId: 'a3a3a3a3-1111-4222-8333-444455556666',
        title: '书名',
      }).success,
    ).toBe(true)
    expect(
      progressSchema.safeParse({ cfi: 'epubcfi(/6/2)', percentage: 1.2 })
        .success,
    ).toBe(false)
    expect(
      bookmarkSchema.safeParse({ cfi: 'epubcfi(/6/2)', percentage: 0.5 })
        .success,
    ).toBe(true)
    expect(
      reportSchema.safeParse({ targetType: 'nope', targetId: '', reason: '' })
        .success,
    ).toBe(false)
  })
})

describe('utilities', () => {
  it('parses tag JSON defensively', () => {
    expect(parseTags('["科幻","短篇"]')).toEqual(['科幻', '短篇'])
    expect(parseTags('not json')).toEqual([])
    expect(parseTags('{"a":1}')).toEqual([])
    expect(parseTags(null)).toEqual([])
  })

  it('escapes LIKE wildcards', () => {
    expect(likePattern('100%_off')).toBe('%100\\%\\_off%')
  })

  it('detects zip/epub signatures', () => {
    const epub = new Uint8Array([0x50, 0x4b, 0x03, 0x04])
    expect(isEpubZip(epub)).toBe(true)
    expect(isZip(new Uint8Array([0x50, 0x4b]))).toBe(true)
    expect(isEpubZip(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(false)
  })

  it('falls back on malformed JSON', () => {
    expect(safeJsonParse('{"ok":true}', { ok: false })).toEqual({ ok: true })
    expect(safeJsonParse('{', { ok: false })).toEqual({ ok: false })
  })
})

describe('row serialization', () => {
  const bookRow = {
    id: 'book-1',
    user_id: 'user-1',
    title: '背影',
    author: '朱自清',
    file_key: 'users/u/books/b.epub',
    file_size: 1234,
    cover_key: 'users/u/covers/b.jpg',
    content_hash: null,
    status: 'reading' as const,
    progress: 0.42,
    cfi: 'epubcfi(/6/2)',
    added_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
    last_read_at: '2026-01-02T00:00:00.000Z',
    finished_at: null,
    source: 'upload' as const,
    public_book_id: null,
    shared: 0,
    bookmark_count: 2,
  }

  it('maps a book row to the API DTO', () => {
    const book = toBook(bookRow)
    expect(book.coverUrl).toBe('/api/books/book-1/cover')
    expect(book.progress).toBe(0.42)
    expect(book.bookmarkCount).toBe(2)
  })

  it('hides moderation notes unless requested', () => {
    const row = {
      id: 'p1',
      title: '书',
      author: null,
      description: '简介',
      category: 'literature',
      language: 'zh',
      tags: '["标签"]',
      cover_key: null,
      file_key: 'public/p1.epub',
      file_size: 10,
      content_hash: null,
      uploader_id: 'u1',
      uploader_name: '馆长',
      status: 'rejected' as const,
      review_note: '内容不合规',
      reviewer_id: 'a1',
      created_at: '2026-01-01T00:00:00.000Z',
      reviewed_at: null,
      published_at: null,
      add_count: 0,
      view_count: 0,
      rating_sum: 8,
      rating_count: 2,
    }
    expect(toPublicBook(row).reviewNote).toBeNull()
    expect(toPublicBook(row, { includeModeration: true }).reviewNote).toBe(
      '内容不合规',
    )
    expect(toPublicBook(row).rating).toBe(4)
    expect(toPublicBook(row).tags).toEqual(['标签'])
  })

  it('marks the viewer own review', () => {
    const review = toReview(
      {
        id: 'r1',
        public_book_id: 'p1',
        user_id: 'u1',
        rating: 5,
        content: '很好',
        status: 'visible',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        user_name: '读者',
      },
      'u1',
    )
    expect(review.mine).toBe(true)
    expect(review.userName).toBe('读者')
  })
})

describe('cover storage keys', () => {
  it('keeps the image extension in direct-upload cover keys', () => {
    const key = directKey('u1', 'abc', 'cover', 'png')
    expect(key).toBe('users/u1/covers/abc.png')
    expect(coverExt(key)).toBe('png')
  })

  it('keeps the epub extension in direct-upload book keys', () => {
    expect(directKey('u1', 'abc', 'epub', 'epub')).toBe(
      'users/u1/books/abc.epub',
    )
  })

  it('recognises the extension of a public cover key', () => {
    expect(coverExt('public/p1-cover.webp')).toBe('webp')
    expect(coverExt('users/u1/covers/abc')).toBeNull()
  })
})
