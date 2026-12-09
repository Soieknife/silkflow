import { expect, test } from '@playwright/test'

import { expectToast, loginViaUi, signupViaUi, uniqueEmail } from './helpers'

test.describe('公共书库与书评', () => {
  test('加入书架 → 发表书评 → 编辑书评', async ({ page }) => {
    const email = uniqueEmail('reviews')
    await signupViaUi(page, { email, name: '书评人', password: 'silkflow123' })

    await page.goto('/public')
    await expect(page.locator('.public-card').first()).toBeVisible()
    await page.locator('.public-card-title').first().click()
    await page.waitForURL(/\/public\/[0-9a-f-]+/)

    const title =
      (await page.locator('.detail-info h1').textContent())?.trim() ?? ''
    expect(title.length).toBeGreaterThan(0)

    await page.getByRole('button', { name: '加入', exact: true }).click()
    await expect(
      page.getByRole('button', { name: '阅读', exact: true }),
    ).toBeVisible()
    await expectToast(page, '已加入')

    const reviewText = `自动化书评 ${Date.now()}：排版舒服，读起来很顺。`
    await page.getByLabel('书评内容').fill(reviewText)
    await page.getByRole('button', { name: '发表', exact: true }).click()
    await expectToast(page, '已发表')
    await expect(page.locator('.review', { hasText: reviewText })).toBeVisible()

    await page.getByRole('button', { name: '编辑', exact: true }).click()
    const updated = `${reviewText}（已编辑）`
    await page.getByLabel('书评内容').fill(updated)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await expectToast(page, '已保存')
    await expect(page.locator('.review', { hasText: updated })).toBeVisible()

    await page.goto('/library')
    await expect(page.locator('.book-card', { hasText: title })).toBeVisible()
  })

  test('未登录不显示下载入口', async ({ page, request }) => {
    const catalog = await request.get('/api/public?pageSize=1')
    const payload = (await catalog.json()) as { items: { id: string }[] }
    const publicId = payload.items[0]?.id
    expect(publicId).toBeTruthy()

    await page.goto(`/public/${publicId}`)
    await expect(page.locator('.detail-info h1')).toBeVisible()
    await expect(page.getByRole('link', { name: '下载' })).toHaveCount(0)

    await loginViaUi(page, 'lin@silkflow.local', 'silkflow123')
    await page.goto(`/public/${publicId}`)
    await expect(page.locator('.detail-info h1')).toBeVisible()
    await expect(page.getByRole('link', { name: '下载' })).toHaveCount(1)
  })

  test('同一本书只能发表一条书评', async ({ page }) => {
    const email = uniqueEmail('duplicate')
    await signupViaUi(page, {
      email,
      name: '重复书评',
      password: 'silkflow123',
    })

    await page.goto('/public')
    await page.locator('.public-card-title').first().click()
    await page.waitForURL(/\/public\//)

    await page.getByLabel('书评内容').fill('第一条书评，内容足够长。')
    await page.getByRole('button', { name: '发表', exact: true }).click()
    await expectToast(page, '已发表')
    await expect(
      page.getByRole('button', { name: '发表', exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '编辑', exact: true }),
    ).toBeVisible()
  })

  test('公共书库支持搜索与分类过滤', async ({ page }) => {
    await page.goto('/public')
    await expect(page.locator('.public-card').first()).toBeVisible()

    await page.getByRole('button', { name: '文学', exact: true }).click()
    await expect(page.locator('.public-card').first()).toBeVisible()

    await page.getByLabel('搜索书库').fill('不存在的书名 12345')
    await expect(page.locator('.empty')).toBeVisible()
    await page.getByRole('button', { name: '清空', exact: true }).click()
    await expect(page.locator('.public-card').first()).toBeVisible()
  })
})
