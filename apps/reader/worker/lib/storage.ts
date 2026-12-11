import type { AppContext } from '../types'

import { notFound, payloadTooLarge, unsupportedMedia } from './errors'
import { getLibrary } from './object-store'
import { isEpubZip, isZip } from './utils'

export const MB = 1024 * 1024

const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])
const EPUB_TYPES = new Set([
  'application/epub+zip',
  'application/epub',
  'application/zip',
  'application/octet-stream',
])

export type ImageExt = 'jpg' | 'png' | 'webp' | 'gif'

export function imageExt(contentType: string): ImageExt | null {
  switch (contentType) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    default:
      return null
  }
}

function mimeFromMagic(header: Uint8Array): string | null {
  if (header.length < 12) return null
  if (
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47
  ) {
    return 'image/png'
  }
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff)
    return 'image/jpeg'
  const riff = String.fromCharCode(...header.slice(0, 4))
  const webp = String.fromCharCode(...header.slice(8, 12))
  if (riff === 'RIFF' && webp === 'WEBP') return 'image/webp'
  if (String.fromCharCode(...header.slice(0, 3)) === 'GIF') return 'image/gif'
  return null
}

export function isImageContentType(value: string): boolean {
  return IMAGE_TYPES.has(value)
}

export function isEpubContentType(value: string): boolean {
  return EPUB_TYPES.has(value)
}

/** Normalizes a browser-supplied content type (may include parameters). */
export function bareContentType(
  raw: string | undefined | null,
  fallback: string,
): string {
  const value = raw?.split(';')[0]?.trim().toLowerCase()
  return value || fallback
}

export function assertUploadSize(size: number, limit: number, label: string) {
  if (!Number.isFinite(size) || size <= 0)
    throw payloadTooLarge(`${label}大小为 0 或无法读取`)
  if (size > limit) {
    throw payloadTooLarge(`${label}不能超过 ${Math.round(limit / MB)} MB`)
  }
}

/**
 * Reads the first bytes of a stored object to verify its real type
 * (a .epub must be a ZIP archive; covers must be real images).
 */
export async function sniffObject(
  c: AppContext,
  key: string,
  kind: 'epub' | 'image',
): Promise<string | null> {
  const head = await getLibrary(c.env).get(key, {
    range: { offset: 0, length: 16 },
  })
  if (!head) return null
  const bytes = new Uint8Array(await head.arrayBuffer())
  if (kind === 'epub') {
    if (!isEpubZip(bytes) && !isZip(bytes))
      throw unsupportedMedia('文件不是有效的 EPUB')
    return null
  }
  const mime = mimeFromMagic(bytes)
  if (!mime || !isImageContentType(mime))
    throw unsupportedMedia('封面必须是图片文件')
  return mime
}

export interface ServeOptions {
  contentType?: string
  cacheControl?: string
  downloadName?: string
}

function parseRange(header: string | undefined, size: number) {
  if (!header) return null
  const match = /^bytes=(\d+)-(\d+)$/.exec(header.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Math.min(Number(match[2]), size - 1)
  if (!Number.isFinite(start) || start > end) return null
  return { offset: start, length: end - start + 1 }
}

export async function serveObject(
  c: AppContext,
  key: string,
  options: ServeOptions = {},
): Promise<Response> {
  const library = getLibrary(c.env)

  // Large objects go browser <-> OSS directly. Proxying or even HEADing them
  // from a cross-border Worker is slow and can fail; the caller already
  // authorized the book.
  if (library.presignGet && c.req.query('proxy') !== '1') {
    const url = await library.presignGet(key)
    return Response.redirect(url, 302)
  }

  const head = await library.head(key)
  if (!head) throw notFound('文件不存在')

  const etag = head.httpEtag || head.etag
  if (etag && c.req.header('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag } })
  }

  const range = parseRange(c.req.header('range'), head.size) ?? undefined
  const object = await library.get(key, range ? { range } : undefined)
  if (!object) throw notFound('文件不存在')

  const headers = new Headers()
  headers.set(
    'content-type',
    options.contentType ||
      object.httpMetadata?.contentType ||
      (key.endsWith('.epub')
        ? 'application/epub+zip'
        : 'application/octet-stream'),
  )
  headers.set(
    'cache-control',
    options.cacheControl ?? 'private, max-age=0, must-revalidate',
  )
  headers.set('accept-ranges', 'bytes')
  headers.set('x-content-type-options', 'nosniff')
  if (etag) headers.set('etag', etag)
  if (options.downloadName) {
    headers.set(
      'content-disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(options.downloadName)}`,
    )
  }

  if (range && object.range) {
    const start = range.offset
    const length = range.length
    headers.set(
      'content-range',
      `bytes ${start}-${start + length - 1}/${head.size}`,
    )
    headers.set('content-length', String(length))
    return new Response(object.body, { status: 206, headers })
  }

  headers.set('content-length', String(head.size))
  return new Response(object.body, { status: 200, headers })
}

export async function deleteObjects(
  c: AppContext,
  keys: (string | null | undefined)[],
) {
  const valid = keys.filter((key): key is string => Boolean(key))
  if (valid.length === 0) return
  await getLibrary(c.env).delete(valid)
}

/** Server-side copy within R2 (the object body is streamed, never buffered). */
export async function copyObject(
  c: AppContext,
  sourceKey: string,
  destinationKey: string,
  contentType?: string,
): Promise<boolean> {
  const library = getLibrary(c.env)
  if (library.copy) {
    return library.copy(sourceKey, destinationKey, contentType)
  }
  const object = await library.get(sourceKey)
  if (!object) return false
  await library.put(destinationKey, object.body, {
    httpMetadata: contentType
      ? { ...object.httpMetadata, contentType }
      : object.httpMetadata,
    size: object.size,
  })
  return true
}

/**
 * Deletes an object only when no D1 row references it. Public-library files are
 * shared with readers' libraries, so a takedown must not break existing books.
 */
export async function deleteObjectIfUnreferenced(
  c: AppContext,
  key: string | null,
) {
  if (!key) return
  const row = await c.env.DB.prepare(
    `SELECT (
        (SELECT COUNT(*) FROM books WHERE file_key = ?1 OR cover_key = ?1) +
        (SELECT COUNT(*) FROM public_books WHERE file_key = ?1 OR cover_key = ?1)
     ) AS refs`,
  )
    .bind(key)
    .first<{ refs: number }>()
  if (!row || Number(row.refs) === 0) {
    await getLibrary(c.env).delete(key)
  }
}
