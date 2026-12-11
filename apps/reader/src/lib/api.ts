import type {
  AdminOverview,
  AdminUser,
  Annotation,
  AuditEntry,
  Book,
  Bookmark,
  BookUpdate,
  ImportBookInput,
  MeResponse,
  Page,
  ProgressUpdate,
  PublicBook,
  PublicBookDetail,
  Report,
  Review,
  SessionResponse,
  SubmitPublicInput,
  User,
  UserSettings,
} from '@shared/types'

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code = 'error',
    public readonly field?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

interface RequestOptions {
  method?: string
  body?: unknown
  signal?: AbortSignal
  keepalive?: boolean
  /** Bypass the in-memory cache (used by background revalidation). */
  noCache?: boolean
}

const REQUEST_TIMEOUT_MS = 15_000
const GET_RETRY_DELAY_MS = 400

/**
 * Client-side cache for GET responses. Navigating back to a page paints from
 * memory instantly; stale entries refresh in the background. Mutations clear
 * the cache so lists never show deleted or edited data.
 */
const CACHE_TTL_MS = 30_000
const CACHE_LIMIT = 120

interface CacheEntry {
  data: unknown
  at: number
}

const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

function cacheKey(path: string): string {
  return path
}

function isCacheable(path: string, method: string): boolean {
  if (method !== 'GET') return false
  if (!path.startsWith('/api/')) return false
  if (path.startsWith('/api/auth')) return false
  if (path.includes('/file')) return false
  return true
}

export function clearApiCache(prefix?: string): void {
  if (!prefix) {
    cache.clear()
    return
  }
  for (const key of cache.keys()) {
    if (key.includes(prefix)) cache.delete(key)
  }
}

export function peekApiCache<T>(path: string): T | null {
  const entry = cache.get(cacheKey(path))
  if (!entry) return null
  return entry.data as T
}

function store(path: string, data: unknown): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
  cache.set(cacheKey(path), { data, at: Date.now() })
}

/** Applies an optimistic patch to cached shelf/detail entries. */
function patchBookInCache(bookId: string, patch: Partial<Book>): void {
  for (const entry of cache.values()) {
    const page = entry.data as Page<Book> | undefined
    if (!page || !Array.isArray(page.items)) continue
    const index = page.items.findIndex((book) => book.id === bookId)
    if (index >= 0) {
      page.items[index] = { ...page.items[index], ...patch }
    }
  }
  const detail = cache.get(`/api/books/${bookId}`)?.data as
    { book: Book } | undefined
  if (detail?.book) detail.book = { ...detail.book, ...patch }
}

/** Refreshes a stale cache entry in the background (de-duplicated). */
function revalidate(path: string, options: RequestOptions): void {
  const key = cacheKey(path)
  if (inflight.has(key)) return
  const promise = requestWithRetry(path, { ...options, noCache: true })
    .then((data) => store(path, data))
    .catch(() => undefined)
    .finally(() => inflight.delete(key))
  inflight.set(key, promise)
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const key = cacheKey(path)

  if (isCacheable(path, method) && !options.noCache) {
    const entry = cache.get(key)
    if (entry) {
      if (Date.now() - entry.at > CACHE_TTL_MS) revalidate(path, options)
      return entry.data as T
    }
  }

  if (inflight.has(key)) {
    return (await inflight.get(key)) as T
  }

  const promise = requestWithRetry<T>(path, options)
  if (isCacheable(path, method)) inflight.set(key, promise)

  try {
    const data = await promise
    if (isCacheable(path, method)) store(path, data)
    else if (method !== 'GET') {
      const progressMatch = /^\/api\/books\/([^/]+)\/progress$/.exec(path)
      if (progressMatch) {
        // Patch the shelf instantly so returning to it shows the new position
        // without another round-trip.
        const body = options.body as ProgressUpdate
        const bookId = progressMatch[1]!
        patchBookInCache(bookId, {
          progress: body.percentage,
          cfi: body.cfi,
          status: (data as { status: Book['status'] }).status,
          lastReadAt: new Date().toISOString(),
        })
        clearApiCache('/api/me')
      } else if (path.includes('/bookmarks')) {
        clearApiCache('/api/books')
      } else {
        clearApiCache()
      }
    }
    return data
  } finally {
    inflight.delete(key)
  }
}

async function requestWithRetry<T>(
  path: string,
  options: RequestOptions,
): Promise<T> {
  const method = options.method ?? 'GET'
  const canRetry = method === 'GET'
  let attempt = 0

  for (;;) {
    try {
      return await requestOnce<T>(path, options)
    } catch (error) {
      const retryable =
        error instanceof ApiError &&
        (error.status === 0 ||
          error.status === 502 ||
          error.status === 503 ||
          error.status === 504)
      if (!canRetry || attempt >= 1 || !retryable || options.signal?.aborted) {
        throw error
      }
      attempt += 1
      await delay(GET_RETRY_DELAY_MS)
    }
  }
}

async function requestOnce<T>(
  path: string,
  options: RequestOptions,
): Promise<T> {
  const { method = 'GET', body, signal, keepalive } = options
  const headers: Record<string, string> = { accept: 'application/json' }
  if (body !== undefined) headers['content-type'] = 'application/json'

  const timeout = new AbortController()
  const timer = window.setTimeout(() => timeout.abort(), REQUEST_TIMEOUT_MS)
  const combinedSignal =
    typeof AbortSignal.any === 'function'
      ? AbortSignal.any(signal ? [signal, timeout.signal] : [timeout.signal])
      : timeout.signal

  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: combinedSignal,
      keepalive,
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      if (timeout.signal.aborted) {
        throw new ApiError('请求超时', 0, 'timeout')
      }
      throw error
    }
    throw new ApiError('网络错误', 0, 'network')
  } finally {
    window.clearTimeout(timer)
  }

  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }

  if (!response.ok) {
    const payload = (data ?? {}) as {
      message?: string
      error?: string
      field?: string
    }
    throw new ApiError(
      payload.message || `请求失败（${response.status}）`,
      response.status,
      payload.error || 'error',
      payload.field,
    )
  }

  return data as T
}

function query(
  params: Record<string, string | number | undefined | null>,
): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '')
      search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

export interface UploadedFile {
  uploadId: string
  size: number
  contentType: string
}

interface DirectUpload {
  uploadId: string
  key: string
  url: string
  contentType: string
  headers: Record<string, string>
  expiresIn: number
}

function legacyUploadFile(
  file: File,
  kind: 'epub' | 'cover',
  onProgress?: (fraction: number) => void,
): Promise<UploadedFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/uploads?kind=${kind}`)
    xhr.withCredentials = true
    xhr.timeout = 120_000
    xhr.setRequestHeader(
      'content-type',
      kind === 'cover' ? file.type || 'image/jpeg' : 'application/epub+zip',
    )

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(event.loaded / event.total)
      }
    }

    xhr.onload = () => {
      let data: unknown = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = null
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as UploadedFile)
      } else {
        const payload = (data ?? {}) as { message?: string; error?: string }
        reject(
          new ApiError(
            payload.message || '上传失败',
            xhr.status,
            payload.error || 'upload_failed',
          ),
        )
      }
    }
    xhr.onerror = () => reject(new ApiError('上传中断', 0, 'network'))
    xhr.ontimeout = () => reject(new ApiError('上传超时', 0, 'timeout'))
    xhr.onabort = () => reject(new ApiError('上传已取消', 0, 'aborted'))
    xhr.send(file)
  })
}

function putToObjectStorage(
  upload: DirectUpload,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', upload.url)
    xhr.timeout = 300_000
    for (const [name, value] of Object.entries(upload.headers)) {
      xhr.setRequestHeader(name, value)
    }
    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(event.loaded / event.total)
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else {
        reject(new ApiError('上传失败，请重试', xhr.status, 'upload_failed'))
      }
    }
    xhr.onerror = () => reject(new ApiError('上传中断', 0, 'network'))
    xhr.ontimeout = () => reject(new ApiError('上传超时', 0, 'timeout'))
    xhr.onabort = () => reject(new ApiError('上传已取消', 0, 'aborted'))
    xhr.send(file)
  })
}

export async function uploadFile(
  file: File,
  kind: 'epub' | 'cover',
  onProgress?: (fraction: number) => void,
): Promise<UploadedFile> {
  const contentType =
    kind === 'cover' ? file.type || 'image/jpeg' : 'application/epub+zip'

  let direct: DirectUpload
  try {
    direct = await request<DirectUpload>('/api/uploads/direct', {
      method: 'POST',
      body: { kind, size: file.size, contentType },
    })
  } catch (error) {
    // Local/dev and R2 deployments keep the streaming endpoint.
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.status === 501)
    ) {
      return legacyUploadFile(file, kind, onProgress)
    }
    throw error
  }

  // Once a presigned URL was issued, a failed PUT means OSS itself is
  // unreachable; the Worker proxy would be equally broken or slower.
  await putToObjectStorage(direct, file, onProgress)
  return {
    uploadId: direct.uploadId,
    size: file.size,
    contentType: direct.contentType,
  }
}

export const api = {
  auth: {
    session: () => request<SessionResponse>('/api/auth/session'),
    login: (email: string, password: string) =>
      request<{ user: User }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      }),
    signup: (email: string, name: string, password: string) =>
      request<{ user: User }>('/api/auth/signup', {
        method: 'POST',
        body: { email, name, password },
      }),
    logout: () =>
      request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  },

  me: {
    get: () => request<MeResponse>('/api/me'),
    update: (name: string) =>
      request<{ user: User }>('/api/me', { method: 'PATCH', body: { name } }),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ ok: boolean }>('/api/me/password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      }),
    deleteAccount: (password: string) =>
      request<{ ok: boolean }>('/api/me', {
        method: 'DELETE',
        body: { password },
      }),
    settings: {
      get: () => request<UserSettings>('/api/me/settings'),
      save: (settings: UserSettings) =>
        request<UserSettings>('/api/me/settings', {
          method: 'PUT',
          body: settings,
        }),
    },
  },

  books: {
    list: (params: {
      status?: string
      q?: string
      sort?: string
      page?: number
      pageSize?: number
    }) => request<Page<Book>>(`/api/books${query(params)}`),
    get: (id: string) => request<{ book: Book }>(`/api/books/${id}`),
    create: (input: ImportBookInput) =>
      request<{ book: Book }>('/api/books', { method: 'POST', body: input }),
    update: (id: string, input: BookUpdate) =>
      request<{ book: Book }>(`/api/books/${id}`, {
        method: 'PATCH',
        body: input,
      }),
    updateProgress: (id: string, input: ProgressUpdate) =>
      request<{ ok: boolean; status: string }>(`/api/books/${id}/progress`, {
        method: 'PATCH',
        body: input,
        keepalive: true,
      }),
    remove: (id: string) =>
      request<{ ok: boolean }>(`/api/books/${id}`, { method: 'DELETE' }),
    bookmarks: (id: string) =>
      request<{ items: Bookmark[] }>(`/api/books/${id}/bookmarks`),
    addBookmark: (
      id: string,
      input: { cfi: string; label: string; percentage: number },
    ) =>
      request<{ bookmark: Bookmark }>(`/api/books/${id}/bookmarks`, {
        method: 'POST',
        body: input,
      }),
    removeBookmark: (id: string, bookmarkId: string) =>
      request<{ ok: boolean }>(`/api/books/${id}/bookmarks/${bookmarkId}`, {
        method: 'DELETE',
      }),
    annotations: (id: string) =>
      request<{ items: Annotation[] }>(`/api/books/${id}/annotations`),
    addAnnotation: (
      id: string,
      input: {
        cfi: string
        type: Annotation['type']
        color?: string
        text?: string
        note?: string
      },
    ) =>
      request<{ annotation: Annotation }>(`/api/books/${id}/annotations`, {
        method: 'POST',
        body: input,
      }),
    updateAnnotation: (
      id: string,
      annotationId: string,
      input: { color?: string; note?: string | null },
    ) =>
      request<{ annotation: Annotation }>(
        `/api/books/${id}/annotations/${annotationId}`,
        { method: 'PATCH', body: input },
      ),
    removeAnnotation: (id: string, annotationId: string) =>
      request<{ ok: boolean }>(`/api/books/${id}/annotations/${annotationId}`, {
        method: 'DELETE',
      }),
    fileUrl: (id: string) => `/api/books/${id}/file`,
  },

  uploads: { file: uploadFile },

  public: {
    list: (params: {
      q?: string
      category?: string
      language?: string
      sort?: string
      page?: number
      pageSize?: number
    }) => request<Page<PublicBook>>(`/api/public${query(params)}`),
    get: (id: string) => request<PublicBookDetail>(`/api/public/${id}`),
    add: (id: string) =>
      request<{ book: Book; created: boolean }>(`/api/public/${id}/add`, {
        method: 'POST',
      }),
    reviews: (id: string, page = 1, pageSize = 10) =>
      request<Page<Review>>(
        `/api/public/${id}/reviews${query({ page, pageSize })}`,
      ),
    createReview: (id: string, input: { rating: number; content: string }) =>
      request<{ review: Review }>(`/api/public/${id}/reviews`, {
        method: 'POST',
        body: input,
      }),
  },

  submissions: {
    create: (input: SubmitPublicInput) =>
      request<{ submission: PublicBook }>('/api/submissions', {
        method: 'POST',
        body: input,
      }),
    mine: (page = 1) =>
      request<Page<PublicBook>>(
        `/api/submissions/mine${query({ page, pageSize: 20 })}`,
      ),
    withdraw: (id: string) =>
      request<{ ok: boolean }>(`/api/submissions/${id}`, {
        method: 'DELETE',
      }),
  },

  reviews: {
    update: (id: string, input: { rating: number; content: string }) =>
      request<{ review: Review }>(`/api/reviews/${id}`, {
        method: 'PATCH',
        body: input,
      }),
    remove: (id: string) =>
      request<{ ok: boolean }>(`/api/reviews/${id}`, { method: 'DELETE' }),
    setVisibility: (id: string, hidden: boolean) =>
      request<{ ok: boolean }>(`/api/reviews/${id}/visibility`, {
        method: 'POST',
        body: { hidden },
      }),
  },

  reports: {
    create: (input: { targetType: string; targetId: string; reason: string }) =>
      request<{ ok: boolean }>('/api/reports', { method: 'POST', body: input }),
  },

  admin: {
    overview: () => request<AdminOverview>('/api/admin/overview'),
    submissions: (params: {
      status?: string
      q?: string
      page?: number
      pageSize?: number
    }) => request<Page<PublicBook>>(`/api/admin/submissions${query(params)}`),
    approve: (id: string, note?: string) =>
      request<{ submission: PublicBook }>(
        `/api/admin/submissions/${id}/approve`,
        { method: 'POST', body: { note } },
      ),
    reject: (id: string, note: string) =>
      request<{ submission: PublicBook }>(
        `/api/admin/submissions/${id}/reject`,
        { method: 'POST', body: { note } },
      ),
    removeBook: (id: string, note: string) =>
      request<{ submission: PublicBook }>(
        `/api/admin/submissions/${id}/remove`,
        { method: 'POST', body: { note } },
      ),
    purgeSubmission: (id: string) =>
      request<{ ok: boolean; removedBooks: number }>(
        `/api/admin/submissions/${id}`,
        { method: 'DELETE' },
      ),
    users: (params: {
      q?: string
      status?: string
      page?: number
      pageSize?: number
    }) => request<Page<AdminUser>>(`/api/admin/users${query(params)}`),
    updateUser: (
      id: string,
      input: { role?: string; status?: string; name?: string },
    ) =>
      request<{ user: AdminUser }>(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: input,
      }),
    deleteUser: (id: string) =>
      request<{ ok: boolean; removedFiles: number; removedBooks: number }>(
        `/api/admin/users/${id}`,
        {
          method: 'DELETE',
        },
      ),
    reports: (params: { status?: string; page?: number; pageSize?: number }) =>
      request<Page<Report>>(`/api/admin/reports${query(params)}`),
    resolveReport: (id: string, action: string, note?: string) =>
      request<{ ok: boolean }>(`/api/admin/reports/${id}/resolve`, {
        method: 'POST',
        body: { action, note },
      }),
    audit: (page = 1) =>
      request<Page<AuditEntry>>(`/api/admin/audit${query({ page })}`),
    submissionFileUrl: (id: string) => `/api/admin/submissions/${id}/file`,
    submissionCoverUrl: (id: string) => `/api/admin/submissions/${id}/cover`,
  },
}
