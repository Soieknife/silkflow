import type { Env } from '../env'

export interface ObjectMetadata {
  contentType?: string
  cacheControl?: string
}

export interface LibraryHead {
  size: number
  etag?: string
  httpEtag?: string
  uploaded?: Date
  httpMetadata?: ObjectMetadata
  checksums?: { md5?: ArrayBuffer }
}

export interface LibraryObject extends LibraryHead {
  body: ReadableStream
  range?: { offset: number; length: number }
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface LibraryList {
  objects: { key: string; uploaded?: Date }[]
  truncated: boolean
  cursor?: string
}

export interface Library {
  head(key: string): Promise<LibraryHead | null>
  get(
    key: string,
    options?: { range?: { offset: number; length: number } },
  ): Promise<LibraryObject | null>
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: { httpMetadata?: ObjectMetadata; size?: number },
  ): Promise<unknown>
  delete(keys: string | string[]): Promise<void>
  list(options?: {
    prefix?: string
    cursor?: string
    limit?: number
  }): Promise<LibraryList>
  copy?(
    sourceKey: string,
    destinationKey: string,
    contentType?: string,
  ): Promise<boolean>
  presignGet?(key: string, expiresSeconds?: number): Promise<string>
  presignPut?(
    key: string,
    contentType: string,
    expiresSeconds?: number,
  ): Promise<string>
}

/** R2-backed adapter, used as the default and as a migration source. */
function r2Library(env: Env): Library {
  const bucket = env.LIBRARY
  return {
    head: (key) => bucket.head(key) as unknown as Promise<LibraryHead | null>,
    get: (key, options) =>
      bucket.get(
        key,
        options as unknown as Parameters<R2Bucket['get']>[1],
      ) as unknown as Promise<LibraryObject | null>,
    put: (key, value, options) =>
      bucket.put(
        key,
        value as unknown as Parameters<R2Bucket['put']>[1],
        options as unknown as Parameters<R2Bucket['put']>[2],
      ),
    delete: async (keys) => {
      await bucket.delete(keys)
    },
    copy: async (sourceKey, destinationKey) => {
      const object = await bucket.get(sourceKey)
      if (!object) return false
      await bucket.put(destinationKey, object.body, {
        httpMetadata: object.httpMetadata,
      })
      return true
    },
    list: async (options) => {
      const result = await bucket.list(
        options as unknown as Parameters<R2Bucket['list']>[0],
      )
      return {
        objects: result.objects.map((object) => ({
          key: object.key,
          uploaded: object.uploaded,
        })),
        truncated: result.truncated,
        cursor: result.truncated ? result.cursor : undefined,
      }
    },
  }
}

function encodeKey(key: string): string {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function md5FromEtag(etag: string | null | undefined): ArrayBuffer | undefined {
  if (!etag) return undefined
  const hex = etag.replace(/^"|"$/g, '')
  if (!/^[a-f0-9]{32}$/i.test(hex)) return undefined
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes.buffer
}

function xmlDecode(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

/** Minimal Alibaba Cloud OSS client using the V1 HMAC-SHA1 signature. */
class OssLibrary implements Library {
  private readonly bucket: string
  private readonly endpoint: string
  private readonly accessKeyId: string
  private readonly accessKeySecret: string

  constructor(env: Env) {
    this.bucket = env.OSS_BUCKET!
    this.endpoint = (env.OSS_ENDPOINT || 'https://oss-cn-beijing.aliyuncs.com')
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '')
    this.accessKeyId = env.OSS_ACCESS_KEY_ID!
    this.accessKeySecret = env.OSS_ACCESS_KEY_SECRET!
  }

  private async signedFetch(
    method: string,
    key: string,
    options: {
      contentType?: string
      body?: BodyInit
      headers?: Record<string, string>
      size?: number
    } = {},
  ): Promise<Response> {
    const date = new Date().toUTCString()
    const contentType = options.contentType ?? ''
    const canonicalResource = `/${this.bucket}/${key.replace(/^\//, '')}`
    const stringToSign = `${method}\n\n${contentType}\n${date}\n${canonicalResource}`
    const encoder = new TextEncoder()
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(this.accessKeySecret),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign(
      'HMAC',
      cryptoKey,
      encoder.encode(stringToSign),
    )
    const authorization = `OSS ${this.accessKeyId}:${bytesToBase64(
      new Uint8Array(signature),
    )}`

    const headers: Record<string, string> = {
      Date: date,
      Authorization: authorization,
      ...(options.headers ?? {}),
    }
    if (contentType) headers['Content-Type'] = contentType
    if (options.size !== undefined) {
      headers['Content-Length'] = String(options.size)
    }

    return fetch(`https://${this.bucket}.${this.endpoint}/${encodeKey(key)}`, {
      method,
      headers,
      body: options.body,
      // Workers require duplex for streamed request bodies.
      ...(options.body instanceof ReadableStream
        ? ({ duplex: 'half' } as Record<string, string>)
        : {}),
    } as RequestInit)
  }

  async head(key: string): Promise<LibraryHead | null> {
    const response = await this.signedFetch('HEAD', key)
    if (response.status === 404) return null
    if (!response.ok) {
      throw new Error(`OSS HEAD ${response.status}`)
    }
    const etag = response.headers.get('etag')
    return {
      size: Number(response.headers.get('content-length') ?? 0),
      etag: etag ?? undefined,
      httpEtag: etag ?? undefined,
      uploaded: response.headers.get('last-modified')
        ? new Date(response.headers.get('last-modified')!)
        : undefined,
      httpMetadata: {
        contentType: response.headers.get('content-type') ?? undefined,
        cacheControl: response.headers.get('cache-control') ?? undefined,
      },
      checksums: { md5: md5FromEtag(etag) },
    }
  }

  async get(
    key: string,
    options?: { range?: { offset: number; length: number } },
  ): Promise<LibraryObject | null> {
    const headers: Record<string, string> = {}
    if (options?.range) {
      headers.Range = `bytes=${options.range.offset}-${
        options.range.offset + options.range.length - 1
      }`
    }
    const response = await this.signedFetch('GET', key, { headers })
    if (response.status === 404) return null
    if (!response.ok) {
      throw new Error(`OSS GET ${response.status}`)
    }

    const contentLength = Number(response.headers.get('content-length') ?? 0)
    const contentRange = response.headers.get('content-range')
    const total = contentRange
      ? Number(contentRange.split('/')[1] || contentLength)
      : contentLength
    const etag = response.headers.get('etag')
    // Buffer the object inside the Worker. Streaming a cross-border OSS body
    // through a Worker can be cut short; completing the read first guarantees
    // Content-Length matches what the browser receives.
    const buffer = await response.arrayBuffer()
    const body = new Blob([buffer]).stream()

    return {
      body,
      size: total || buffer.byteLength,
      etag: etag ?? undefined,
      httpEtag: etag ?? undefined,
      range: options?.range,
      httpMetadata: {
        contentType: response.headers.get('content-type') ?? undefined,
        cacheControl: response.headers.get('cache-control') ?? undefined,
      },
      checksums: { md5: md5FromEtag(etag) },
      arrayBuffer: async () => buffer,
    }
  }

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: { httpMetadata?: ObjectMetadata; size?: number },
  ): Promise<unknown> {
    const contentType =
      options?.httpMetadata?.contentType || 'application/octet-stream'
    let body: BodyInit
    let size = options?.size

    if (value instanceof ReadableStream) {
      // Buffer before signing/sending: Workers' streamed external PUTs with an
      // explicit Content-Length are unreliable against OSS.
      const buffered = await new Response(value).arrayBuffer()
      body = buffered
      size = buffered.byteLength
    } else if (typeof value === 'string') {
      const encoded = new TextEncoder().encode(value)
      body = encoded
      size = size ?? encoded.byteLength
    } else if (value instanceof Blob) {
      body = value
      size = size ?? value.size
    } else if (value instanceof ArrayBuffer) {
      body = value
      size = size ?? value.byteLength
    } else {
      body = value as ArrayBufferView
      size = size ?? value.byteLength
    }

    const headers: Record<string, string> = {}
    if (options?.httpMetadata?.cacheControl) {
      headers['Cache-Control'] = options.httpMetadata.cacheControl
    }

    const response = await this.signedFetch('PUT', key, {
      contentType,
      body,
      size,
      headers,
    })
    if (!response.ok) {
      throw new Error(`OSS PUT ${response.status}`)
    }
    return response
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys]
    for (let index = 0; index < list.length; index += 8) {
      await Promise.all(
        list.slice(index, index + 8).map(async (key) => {
          const response = await this.signedFetch('DELETE', key)
          if (!response.ok && response.status !== 404) {
            throw new Error(`OSS DELETE ${response.status}`)
          }
        }),
      )
    }
  }

  private async presign(
    method: 'GET' | 'PUT',
    key: string,
    expiresSeconds: number,
    contentType = '',
  ): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresSeconds
    const canonicalResource = `/${this.bucket}/${key}`
    const stringToSign = `${method}\n\n${contentType}\n${expires}\n${canonicalResource}`
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(this.accessKeySecret),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign(
      'HMAC',
      cryptoKey,
      new TextEncoder().encode(stringToSign),
    )
    const url = new URL(
      `https://${this.bucket}.${this.endpoint}/${encodeKey(key)}`,
    )
    url.searchParams.set('OSSAccessKeyId', this.accessKeyId)
    url.searchParams.set('Expires', String(expires))
    url.searchParams.set('Signature', bytesToBase64(new Uint8Array(signature)))
    return url.toString()
  }

  presignGet(key: string, expiresSeconds = 900): Promise<string> {
    return this.presign('GET', key, expiresSeconds)
  }

  presignPut(
    key: string,
    contentType: string,
    expiresSeconds = 900,
  ): Promise<string> {
    return this.presign('PUT', key, expiresSeconds, contentType)
  }

  async copy(
    sourceKey: string,
    destinationKey: string,
    _contentType?: string,
  ): Promise<boolean> {
    const source = `/${this.bucket}/${encodeKey(sourceKey)}`
    const date = new Date().toUTCString()
    const canonicalHeaders = `x-oss-copy-source:${source}\n`
    const canonicalResource = `/${this.bucket}/${destinationKey}`
    const stringToSign = `PUT\n\n\n${date}\n${canonicalHeaders}${canonicalResource}`
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(this.accessKeySecret),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign(
      'HMAC',
      cryptoKey,
      new TextEncoder().encode(stringToSign),
    )
    const response = await fetch(
      `https://${this.bucket}.${this.endpoint}/${encodeKey(destinationKey)}`,
      {
        method: 'PUT',
        headers: {
          Date: date,
          Authorization: `OSS ${this.accessKeyId}:${bytesToBase64(
            new Uint8Array(signature),
          )}`,
          'x-oss-copy-source': source,
        },
      },
    )
    return response.ok
  }

  async list(options?: {
    prefix?: string
    cursor?: string
    limit?: number
  }): Promise<LibraryList> {
    const params = new URLSearchParams()
    if (options?.prefix) params.set('prefix', options.prefix)
    if (options?.cursor) params.set('marker', options.cursor)
    params.set('max-keys', String(Math.min(options?.limit ?? 1000, 1000)))

    // V1 signing on OSS does not include non-subresource query parameters in
    // the canonical resource, so the bucket path is enough here.
    const date = new Date().toUTCString()
    const canonicalResource = `/${this.bucket}/`
    const stringToSign = `GET\n\n\n${date}\n${canonicalResource}`
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(this.accessKeySecret),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign(
      'HMAC',
      cryptoKey,
      new TextEncoder().encode(stringToSign),
    )
    const response = await fetch(
      `https://${this.bucket}.${this.endpoint}/?${params.toString()}`,
      {
        headers: {
          Date: date,
          Authorization: `OSS ${this.accessKeyId}:${bytesToBase64(
            new Uint8Array(signature),
          )}`,
        },
      },
    )
    if (!response.ok) throw new Error(`OSS LIST ${response.status}`)
    const xml = await response.text()

    const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(
      (match) => {
        const body = match[1] ?? ''
        const key = /<Key>([\s\S]*?)<\/Key>/.exec(body)?.[1] ?? ''
        const modified =
          /<LastModified>([\s\S]*?)<\/LastModified>/.exec(body)?.[1] ?? ''
        return {
          key: xmlDecode(key),
          uploaded: modified ? new Date(modified) : undefined,
        }
      },
    )
    const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml)
    const nextMarker =
      /<NextMarker>([\s\S]*?)<\/NextMarker>/.exec(xml)?.[1] ??
      (truncated ? objects[objects.length - 1]?.key : undefined)

    return {
      objects,
      truncated,
      cursor: truncated ? xmlDecode(nextMarker ?? '') : undefined,
    }
  }
}

export function getLibrary(env: Env): Library {
  if (
    env.STORAGE_DRIVER === 'oss' &&
    env.OSS_BUCKET &&
    env.OSS_ACCESS_KEY_ID &&
    env.OSS_ACCESS_KEY_SECRET
  ) {
    return new OssLibrary(env)
  }
  return r2Library(env)
}

/** Raw R2 access for the one-off migration endpoint/script. */
export function getR2(env: Env): R2Bucket {
  return env.LIBRARY
}
