import { LIMITS } from '@shared/constants'
import { Hono } from 'hono'

import { runtimeConfig } from '../env'
import { badRequest, payloadTooLarge, unsupportedMedia } from '../lib/errors'
import { assertSameOrigin, readJson } from '../lib/http'
import { getLibrary } from '../lib/object-store'
import { enforceRateLimit } from '../lib/rate'
import { requireUser } from '../lib/session'
import {
  assertUploadSize,
  bareContentType,
  imageExt,
  isEpubContentType,
  isImageContentType,
  sniffObject,
} from '../lib/storage'
import { isEpubZip } from '../lib/utils'
import type { AppEnv } from '../types'

const uploads = new Hono<AppEnv>()

function stagingKey(userId: string, uploadId: string, ext: string) {
  return `staging/${userId}/${uploadId}.${ext}`
}

export function directKey(
  userId: string,
  uploadId: string,
  kind: 'epub' | 'cover',
  ext: string,
) {
  return kind === 'epub'
    ? `users/${userId}/books/${uploadId}.epub`
    : `users/${userId}/covers/${uploadId}.${ext}`
}

/**
 * Returns a short-lived OSS PUT URL so the browser can upload the EPUB
 * directly to object storage. Proxying large bodies through a Worker is slow
 * on cross-border links and was truncating transfers.
 */
uploads.post('/direct', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  await enforceRateLimit(c, {
    key: 'upload',
    limit: LIMITS.uploadsPerHour,
    windowSeconds: 3600,
    identifier: user.id,
    message: '上传过于频繁，请稍后再试',
  })

  const library = getLibrary(c.env)
  if (!library.presignPut) {
    return c.json({ error: 'direct_upload_unsupported' }, 501)
  }

  const body = (await readJson(c)) as {
    kind?: string
    size?: number
    contentType?: string
  }
  const config = runtimeConfig(c.env)
  const kind = body.kind === 'cover' ? 'cover' : 'epub'
  const size = Number(body.size ?? 0)
  assertUploadSize(
    size,
    kind === 'cover' ? config.maxCoverBytes : config.maxUploadBytes,
    kind === 'cover' ? '封面' : '电子书',
  )

  const contentType = bareContentType(
    body.contentType,
    kind === 'cover' ? 'image/jpeg' : 'application/epub+zip',
  )
  if (kind === 'cover' && !isImageContentType(contentType)) {
    throw unsupportedMedia('封面只支持 JPG / PNG / WebP / GIF')
  }
  if (kind === 'epub' && !isEpubContentType(contentType)) {
    throw unsupportedMedia('只支持 EPUB 文件')
  }

  const uploadId = crypto.randomUUID()
  const ext = kind === 'cover' ? imageExt(contentType) : 'epub'
  if (!ext) throw unsupportedMedia('封面格式不支持')
  const key = directKey(user.id, uploadId, kind, ext)
  const url = await library.presignPut(key, contentType, 900)

  return c.json({
    uploadId,
    key,
    url,
    contentType,
    headers: { 'Content-Type': contentType },
    expiresIn: 900,
  })
})

/**
 * Streams a raw request body into R2 staging. Returns an opaque upload id that
 * the client references when creating a book or cover. Two-step uploads keep
 * large EPUB bodies out of JSON and let the browser report progress.
 */
uploads.post('/', async (c) => {
  assertSameOrigin(c)
  const user = requireUser(c)
  await enforceRateLimit(c, {
    key: 'upload',
    limit: LIMITS.uploadsPerHour,
    windowSeconds: 3600,
    identifier: user.id,
    message: '上传过于频繁，请稍后再试',
  })

  const config = runtimeConfig(c.env)
  const kind = c.req.query('kind') === 'cover' ? 'cover' : 'epub'
  const body = c.req.raw.body
  if (!body) throw badRequest('没有收到文件内容')

  const contentLength = Number(c.req.header('content-length') ?? 0)
  if (!Number.isFinite(contentLength) || contentLength <= 0) {
    throw badRequest('缺少文件大小信息')
  }

  if (kind === 'cover') {
    const contentType = bareContentType(
      c.req.header('content-type'),
      'image/jpeg',
    )
    if (!isImageContentType(contentType))
      throw unsupportedMedia('封面只支持 JPG / PNG / WebP / GIF')
    assertUploadSize(contentLength, config.maxCoverBytes, '封面')

    const uploadId = crypto.randomUUID()
    const ext = imageExt(contentType)
    if (!ext) throw unsupportedMedia('封面格式不支持')
    const key = stagingKey(user.id, uploadId, ext)

    await getLibrary(c.env).put(key, body, {
      httpMetadata: { contentType, cacheControl: 'private, max-age=0' },
      size: contentLength,
    })
    const head = await getLibrary(c.env).head(key)
    if (!head) throw badRequest('文件上传失败，请重试')
    if (head.size > config.maxCoverBytes) {
      await getLibrary(c.env).delete(key)
      throw payloadTooLarge(
        `封面不能超过 ${Math.round(config.maxCoverBytes / 1024 / 1024)} MB`,
      )
    }
    try {
      await sniffObject(c, key, 'image')
    } catch (error) {
      await getLibrary(c.env).delete(key)
      throw error
    }

    return c.json({ uploadId, size: head.size, contentType })
  }

  const contentType = bareContentType(
    c.req.header('content-type'),
    'application/epub+zip',
  )
  if (!isEpubContentType(contentType))
    throw unsupportedMedia('只支持 EPUB 文件')
  assertUploadSize(contentLength, config.maxUploadBytes, '电子书')

  const uploadId = crypto.randomUUID()
  const key = stagingKey(user.id, uploadId, 'epub')
  await getLibrary(c.env).put(key, body, {
    httpMetadata: {
      contentType: 'application/epub+zip',
      cacheControl: 'private, max-age=0',
    },
    size: contentLength,
  })

  const head = await getLibrary(c.env).head(key)
  if (!head) throw badRequest('文件上传失败，请重试')
  if (head.size > config.maxUploadBytes) {
    await getLibrary(c.env).delete(key)
    throw payloadTooLarge(
      `电子书不能超过 ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB`,
    )
  }

  // Verify the ZIP signature from the first bytes instead of trusting the client.
  const first = await getLibrary(c.env).get(key, {
    range: { offset: 0, length: 8 },
  })
  const header = first
    ? new Uint8Array(await first.arrayBuffer())
    : new Uint8Array()
  if (!isEpubZip(header)) {
    await getLibrary(c.env).delete(key)
    throw unsupportedMedia('文件不是有效的 EPUB')
  }

  return c.json({
    uploadId,
    size: head.size,
    contentType: 'application/epub+zip',
  })
})

export default uploads
