import { expect, request as playwrightRequest, test } from '@playwright/test'

import {
  apiSignup,
  createBookViaApi,
  submitViaApi,
  uniqueEmail,
} from './helpers'

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:8787'

test.describe('接口安全', () => {
  test('未登录访问受保护接口返回 401', async ({ request }) => {
    const books = await request.get('/api/books')
    expect(books.status()).toBe(401)

    const me = await request.get('/api/me')
    expect(me.status()).toBe(401)

    const upload = await request.post('/api/uploads?kind=epub', {
      data: Buffer.from('PK\x03\x04'),
      headers: { 'content-type': 'application/epub+zip' },
    })
    expect(upload.status()).toBe(401)
  })

  test('无法读取其他用户的书', async ({ request }) => {
    const owner = await apiSignup(request, {
      email: uniqueEmail('owner'),
      name: '所有者',
    })
    expect(owner.user.id).toBeTruthy()
    const book = await createBookViaApi(request, {
      title: `私有之书 ${Date.now()}`,
    })

    const anonymous = await playwrightRequest.newContext({ baseURL: BASE_URL })
    const detail = await anonymous.get(`/api/books/${book.id}`)
    expect(detail.status()).toBe(401)

    const other = await playwrightRequest.newContext({ baseURL: BASE_URL })
    await other.post('/api/auth/signup', {
      data: {
        email: uniqueEmail('intruder'),
        name: '路人',
        password: 'silkflow123',
      },
    })
    const fetchDetail = await other.get(`/api/books/${book.id}`)
    expect(fetchDetail.status()).toBe(404)
    const file = await other.get(`/api/books/${book.id}/file`)
    expect(file.status()).toBe(404)

    await anonymous.dispose()
    await other.dispose()
  })

  test('拒绝伪装成 EPUB 的文件', async ({ request }) => {
    await apiSignup(request, { email: uniqueEmail('badfile'), name: '坏文件' })
    const upload = await request.post('/api/uploads?kind=epub', {
      data: Buffer.from('this is definitely not a zip archive'),
      headers: { 'content-type': 'application/epub+zip' },
    })
    expect(upload.status()).toBe(415)
  })

  test('待审核书籍不会出现在公共书库', async ({ request }) => {
    await apiSignup(request, {
      email: uniqueEmail('pending'),
      name: '待审作者',
    })
    const title = `隐藏之书 ${Date.now()}`
    const book = await createBookViaApi(request, { title })
    await submitViaApi(request, book)

    const anonymous = await playwrightRequest.newContext({ baseURL: BASE_URL })
    const catalog = await anonymous.get(
      `/api/public?q=${encodeURIComponent(title)}`,
    )
    const payload = (await catalog.json()) as {
      items: { title: string }[]
      total: number
    }
    expect(payload.items.some((item) => item.title === title)).toBeFalsy()

    const list = await request.get(
      `/api/admin/submissions?status=pending&q=${encodeURIComponent(title)}`,
    )
    expect(list.status()).toBe(403)

    const admin = await playwrightRequest.newContext({ baseURL: BASE_URL })
    await admin.post('/api/auth/login', {
      data: { email: 'admin@silkflow.local', password: 'silkflow123' },
    })
    const adminList = await admin.get(
      `/api/admin/submissions?status=pending&q=${encodeURIComponent(title)}`,
    )
    const adminPayload = (await adminList.json()) as { total: number }
    expect(adminPayload.total).toBeGreaterThan(0)

    await admin.dispose()
    await anonymous.dispose()
  })

  test('未登录不能下载公共 EPUB', async () => {
    const anonymous = await playwrightRequest.newContext({ baseURL: BASE_URL })
    const catalog = await anonymous.get('/api/public?pageSize=1')
    const payload = (await catalog.json()) as { items: { id: string }[] }
    const publicId = payload.items[0]?.id
    expect(publicId).toBeTruthy()

    const denied = await anonymous.get(
      `/api/public/${publicId}/file?download=1`,
    )
    expect(denied.status()).toBe(401)
    const stream = await anonymous.get(`/api/public/${publicId}/file`)
    expect(stream.status()).toBe(401)

    await apiSignup(anonymous, {
      email: uniqueEmail('download'),
      name: '下载读者',
    })
    const allowed = await anonymous.get(
      `/api/public/${publicId}/file?download=1`,
    )
    expect(allowed.status()).toBe(200)
    expect(allowed.headers()['content-type']).toContain('application/epub+zip')
    expect(allowed.headers()['cache-control']).toContain('no-store')

    await anonymous.dispose()
  })

  test('无效参数得到 400', async ({ request }) => {
    await apiSignup(request, {
      email: uniqueEmail('validation'),
      name: '参数测试',
    })
    const emptyReview = await request.post('/api/reports', {
      data: { targetType: 'review', targetId: '', reason: '' },
    })
    expect(emptyReview.status()).toBe(400)

    const badBook = await request.post('/api/books', {
      data: { uploadId: 'not-a-uuid', title: '' },
    })
    expect(badBook.status()).toBe(400)
  })
})
