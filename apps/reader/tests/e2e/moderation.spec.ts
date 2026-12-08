import { expect, request as playwrightRequest, test } from '@playwright/test'

import {
  ADMIN,
  COVER_CN,
  EPUB_CN,
  apiSignup,
  createBookViaApi,
  expectToast,
  loginViaUi,
  apiLogin,
  submitViaApi,
  uniqueEmail,
} from './helpers'

test.describe('投稿与审核', () => {
  test('读者投稿 → 管理员审核上架 → 出现在公共书库', async ({
    page,
    request,
  }) => {
    const email = uniqueEmail('submit')
    await apiSignup(request, { email, name: '投稿人' })
    const title = `待审之书 ${Date.now()}`
    const book = await createBookViaApi(request, {
      file: EPUB_CN,
      cover: COVER_CN,
      title,
      author: '测试作者',
    })
    const submission = await submitViaApi(request, book)
    expect(submission.submission.status).toBe('pending')

    await loginViaUi(page, ADMIN.email, ADMIN.password)
    await page.goto('/admin')
    await page.getByRole('tab', { name: /审核/ }).click()

    const card = page.locator('.mod-card', { hasText: title }).first()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: '上架', exact: true }).click()
    await page.getByRole('button', { name: '确认上架' }).click()
    await expectToast(page, '已上架')

    await page.goto('/public')
    await expect(page.locator('.public-card', { hasText: title })).toBeVisible()
  })

  test('投稿可以不填简介', async ({ request }) => {
    const email = uniqueEmail('nodesc')
    await apiSignup(request, { email, name: '无简介作者' })
    const book = await createBookViaApi(request, {
      file: EPUB_CN,
      title: `无简介之书 ${Date.now()}`,
    })
    const submission = await submitViaApi(request, book, { description: '' })
    expect(submission.submission.status).toBe('pending')
  })

  test('管理员可以彻底删除公共文件', async ({ page, request }) => {
    const email = uniqueEmail('purge')
    await apiSignup(request, { email, name: '待清理作者' })
    const title = `待清理之书 ${Date.now()}`
    const book = await createBookViaApi(request, {
      file: EPUB_CN,
      title,
      author: '测试作者',
    })
    const submission = await submitViaApi(request, book)
    const publicId = submission.submission.id

    await apiLogin(request, ADMIN.email, ADMIN.password)
    const approved = await request.post(
      `/api/admin/submissions/${publicId}/approve`,
      { data: {} },
    )
    expect(approved.ok()).toBe(true)

    await apiLogin(request, email)
    const added = await request.post(`/api/public/${publicId}/add`)
    expect(added.ok()).toBe(true)

    await loginViaUi(page, ADMIN.email, ADMIN.password)
    await page.goto('/admin')
    await page.getByRole('tab', { name: '书目' }).click()
    const row = page.locator('tr', { hasText: title }).first()
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: '删除', exact: true }).last().click()
    await expectToast(page, /已删除/)

    await apiLogin(request, ADMIN.email, ADMIN.password)
    const gone = await request.get(`/api/public/${publicId}`)
    expect(gone.status()).toBe(404)
  })

  test('管理员可以删除用户及其文件', async ({ page, request }) => {
    const email = uniqueEmail('purgeuser')
    await apiSignup(request, { email, name: '待删除用户' })
    await createBookViaApi(request, {
      file: EPUB_CN,
      title: `用户文件 ${Date.now()}`,
    })

    await loginViaUi(page, ADMIN.email, ADMIN.password)
    await page.goto('/admin')
    await page.getByRole('tab', { name: '用户' }).click()
    await page.getByPlaceholder('搜索').fill(email)
    await page.waitForTimeout(600)
    const row = page.locator('tr', { hasText: email }).first()
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: '删除', exact: true }).last().click()
    await expectToast(page, /已删除/)
  })

  test('管理员可以退回不合规的投稿', async ({ page, request }) => {
    const email = uniqueEmail('reject')
    await apiSignup(request, { email, name: '被拒作者' })
    const title = `待退回之书 ${Date.now()}`
    const book = await createBookViaApi(request, { title })
    await submitViaApi(request, book)

    await loginViaUi(page, ADMIN.email, ADMIN.password)
    await page.goto('/admin')
    await page.getByRole('tab', { name: /审核/ }).click()

    const card = page.locator('.mod-card', { hasText: title }).first()
    await card.getByRole('button', { name: '退回' }).click()
    await page.getByLabel('原因').fill('封面与内容不符，请修正后重新提交。')
    await page.getByRole('button', { name: '确认退回' }).click()
    await expectToast(page, '已退回')

    const adminApi = await playwrightRequest.newContext({
      baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:8787',
    })
    await adminApi.post('/api/auth/login', {
      data: { email: ADMIN.email, password: ADMIN.password },
    })
    const list = await adminApi.get('/api/admin/submissions?status=rejected')
    const payload = (await list.json()) as {
      items?: { title: string; status: string }[]
    }
    expect(payload.items?.some((item) => item.title === title)).toBeTruthy()
    await adminApi.dispose()
  })

  test('投稿进度页显示状态与审核说明', async ({ page, request }) => {
    const email = uniqueEmail('mine')
    await apiSignup(request, { email, name: '投稿者' })
    const title = `我的投稿 ${Date.now()}`
    const book = await createBookViaApi(request, { title })
    await submitViaApi(request, book)

    // Signing in through the UI keeps the same cookie jar as the API session.
    await page.goto('/login')
    await page.getByLabel('邮箱', { exact: true }).fill(email)
    await page.getByLabel('密码', { exact: true }).fill('silkflow123')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.waitForURL('**/library')

    await page.goto('/submissions')
    const row = page.locator('.submission', { hasText: title }).first()
    await expect(row).toBeVisible()
    await expect(row.getByText('审核中')).toBeVisible()

    await row.getByRole('button', { name: '撤回', exact: true }).click()
    await page.getByRole('button', { name: '确认撤回' }).click()
    await expectToast(page, '已撤回')
    await expect(row).toHaveCount(0)
  })
})
