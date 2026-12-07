import { expect, test } from '@playwright/test'

import {
  EPUB,
  expectToast,
  loginViaUi,
  readerText,
  resetProgress,
  signupViaUi,
  uniqueEmail,
} from './helpers'

test.describe('书房与阅读器', () => {
  test('上传 EPUB 到云端书房', async ({ page }) => {
    const email = uniqueEmail('uploader')
    await signupViaUi(page, { email, name: '上传者', password: 'silkflow123' })

    const title = `自动化测试之书 ${Date.now()}`
    await page.goto('/upload')
    await page.locator('input[type=file]').setInputFiles(EPUB)

    const titleInput = page.getByLabel('书名', { exact: true })
    await expect(titleInput).toHaveValue(/.+/)
    await titleInput.fill(title)
    await page.getByLabel('作者', { exact: false }).fill('测试作者')
    await page.getByRole('button', { name: /上传 1 本/ }).click()

    await expectToast(page, '已保存')
    await page.goto('/library')
    await expect(page.locator('.book-card', { hasText: title })).toBeVisible()
  })

  test('打开书籍、翻页并把进度同步到云端', async ({ page }) => {
    await loginViaUi(page, 'lin@silkflow.local', 'silkflow123')
    await page.goto('/library')
    const book = await resetProgress(page, '朱自清散文选')
    await page.reload()

    await page
      .locator('.book-card', { hasText: '朱自清散文选' })
      .locator('.book-card-open')
      .first()
      .click()
    await page.waitForURL(/\/read\//)

    expect(await readerText(page)).toContain('背影')

    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(2600)

    await expect(page.locator('.reader-progress-meta span').nth(1)).toHaveText(
      /已同步/,
    )

    const response = await page.request.get(
      '/api/books?pageSize=100&q=' + encodeURIComponent(book.title),
    )
    const payload = (await response.json()) as {
      items: { id: string; progress: number; cfi: string | null }[]
    }
    const saved = payload.items.find((item) => item.id === book.id)
    expect(saved?.cfi).toBeTruthy()
    expect(saved?.progress ?? 0).toBeGreaterThan(0)

    // Reload restores the saved position instead of returning to page one.
    await page.reload()
    expect(await readerText(page)).toContain('背影')
    await page.waitForTimeout(2000)
    await expect(
      page.locator('.reader-progress-meta span').first(),
    ).not.toHaveText('0%')
  })

  test('添加并删除书签', async ({ page }) => {
    await loginViaUi(page, 'momo@silkflow.local', 'silkflow123')
    await page.goto('/library')
    await resetProgress(page, '朱自清散文选')
    await page.reload()

    await page
      .locator('.book-card', { hasText: '朱自清散文选' })
      .locator('.book-card-open')
      .first()
      .click()
    await page.waitForURL(/\/read\//)
    expect(await readerText(page)).toContain('背影')

    await page.getByRole('button', { name: '添加书签' }).click()
    await expect(page.locator('.reader-panel')).toBeVisible()
    const bookmark = page.locator('.bookmark-item').first()
    await expect(bookmark).toBeVisible()

    await page.locator('.bookmark-list .icon-btn').first().click()
    await page.getByRole('button', { name: '删除', exact: true }).click()
    await expect(page.locator('.bookmark-item')).toHaveCount(0)
  })

  test('返回上一页命中缓存，不重新请求', async ({ page }) => {
    await loginViaUi(page, 'lin@silkflow.local', 'silkflow123')
    await page.goto('/library')
    await expect(page.locator('.book-card, .empty').first()).toBeVisible()
    await page.waitForTimeout(500)

    const requests: string[] = []
    page.on('request', (request) => {
      if (
        request.url().includes('/api/books') ||
        request.url().includes('/api/me')
      ) {
        requests.push(request.url())
      }
    })

    await page.getByRole('link', { name: '书库' }).click()
    await page.waitForURL('**/public')
    await page.waitForTimeout(400)
    const before = requests.length

    await page.goBack()
    await page.waitForURL('**/library')
    await expect(page.locator('.book-card, .empty').first()).toBeVisible({
      timeout: 3000,
    })
    await page.waitForTimeout(800)

    expect(requests.length).toBe(before)
  })

  test('阅读设置可以调整字体与主题', async ({ page }) => {
    await loginViaUi(page, 'lin@silkflow.local', 'silkflow123')
    await page.goto('/library')
    await page.locator('.book-card-open').first().click()
    await page.waitForURL(/\/read\//)
    await page.waitForTimeout(2500)

    await page.getByRole('button', { name: '阅读设置' }).click()
    await page.getByRole('button', { name: '增大字号' }).click()
    await expect(page.getByText('20px')).toBeVisible()
    await page.getByRole('button', { name: '深色', exact: true }).click()
    await expect(page.locator('.reader')).toHaveClass(/reader-dark/)
  })
})
