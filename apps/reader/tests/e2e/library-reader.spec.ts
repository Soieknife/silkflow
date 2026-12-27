import fs from 'node:fs/promises'

import { expect, test } from '@playwright/test'

import {
  EPUB,
  EPUB_CN,
  apiSignup,
  createBookViaApi,
  expectToast,
  loginViaUi,
  makeFootnoteEpub,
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

    // Reader mode is synced per account; pin pagination for this test.
    await page.getByRole('button', { name: '阅读设置' }).click()
    await page.getByRole('button', { name: '翻页', exact: true }).click()
    await page.waitForTimeout(1200)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)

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
    await page.waitForSelector('.reader-canvas iframe', { timeout: 30_000 })
    expect((await readerText(page)).length).toBeGreaterThan(20)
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

  test('阅读器支持书内搜索与划线笔记', async ({ page, request }) => {
    const email = uniqueEmail('readerx')
    await apiSignup(request, { email, name: '划线读者' })
    const book = await createBookViaApi(request, {
      file: EPUB_CN,
      title: `划线之书 ${Date.now()}`,
    })
    await loginViaUi(page, email, 'silkflow123')
    await page.goto(`/read/${book.id}`)
    await page.waitForSelector('.reader-canvas iframe', { timeout: 30_000 })
    await page.waitForTimeout(800)

    await page.getByRole('button', { name: '搜索' }).click()
    await page.getByLabel('书内搜索').fill('背影')
    await expect(page.locator('.search-result').first()).toBeVisible({
      timeout: 25_000,
    })
    await page.locator('.search-result').first().click()
    await page.waitForTimeout(800)

    const frame = page
      .frames()
      .find(
        (item) =>
          item !== page.mainFrame() &&
          item.url().includes('.xhtml') &&
          item.url().includes('chapter'),
      )
    const target =
      frame ?? page.frames().find((item) => item !== page.mainFrame())
    expect(target).toBeTruthy()

    await target!.evaluate(() => {
      const paragraph = [...document.querySelectorAll('p')].find(
        (item) => (item.textContent ?? '').trim().length > 20,
      )
      const node = paragraph?.firstChild
      if (!node) return
      const range = document.createRange()
      range.setStart(node, 0)
      range.setEnd(node, Math.min(30, node.textContent?.length ?? 0))
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })

    await expect(page.locator('.selection-menu')).toBeVisible()
    await page.getByRole('button', { name: '高亮' }).click()
    await expectToast(page, '已保存')

    await page.getByRole('button', { name: '目录与书签' }).click()
    await page.getByRole('tab', { name: /笔记/ }).click()
    await expect(page.locator('.annotation-item').first()).toBeVisible()

    const stored = await request.get(`/api/books/${book.id}/annotations`)
    expect(stored.ok()).toBe(true)
    const payload = (await stored.json()) as { items: { type: string }[] }
    expect(payload.items.some((item) => item.type === 'highlight')).toBe(true)
  })

  test('脚注在当前位置弹窗显示，不打开新页面', async ({ page, request }) => {
    const email = uniqueEmail('footnote')
    await apiSignup(request, { email, name: '脚注读者' })
    const file = await makeFootnoteEpub()
    const book = await createBookViaApi(request, {
      file,
      title: `脚注之书 ${Date.now()}`,
    })
    await fs.unlink(file).catch(() => undefined)

    await loginViaUi(page, email, 'silkflow123')
    await page.goto(`/read/${book.id}`)
    await page.waitForSelector('.reader-canvas iframe', { timeout: 30_000 })
    await page.waitForTimeout(800)

    let target = null
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      if (await frame.locator('a.noteref').count()) {
        target = frame
        break
      }
    }
    expect(target).toBeTruthy()

    const beforeUrl = page.url()
    await target!.locator('a.noteref').click()
    await expect(page.locator('.footnote-popover')).toBeVisible()
    await expect(page.locator('.footnote-popover')).toContainText(
      '父亲的爱藏在背影里',
    )
    expect(page.url()).toBe(beforeUrl)
    await expect(page.locator('.reader-title span')).toHaveText('背影')
  })

  test('首次下载时显示下载进度', async ({ page, context, request }) => {
    const email = uniqueEmail('progress')
    await apiSignup(request, { email, name: '进度读者' })
    const book = await createBookViaApi(request, {
      file: EPUB_CN,
      title: `进度之书 ${Date.now()}`,
    })
    await loginViaUi(page, email, 'silkflow123')

    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: 24 * 1024,
      uploadThroughput: 24 * 1024,
      connectionType: 'cellular3g',
    })

    await page.goto(`/read/${book.id}`)
    await expect(page.locator('.reader-downloading')).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.locator('.reader-downloading')).toContainText(/%/)
    await expect(page.locator('.reader-canvas iframe')).toBeVisible({
      timeout: 40_000,
    })

    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
      connectionType: 'none',
    })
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

  test('可以开关仿生阅读', async ({ page }) => {
    await loginViaUi(page, 'lin@silkflow.local', 'silkflow123')
    await page.goto('/library')
    await page.locator('.book-card-open').first().click()
    await page.waitForURL(/\/read\//)
    await page.waitForSelector('.reader-canvas iframe', { timeout: 30_000 })
    await page.waitForTimeout(2500)

    const frame = page.frameLocator('.reader-canvas iframe').first()
    await expect(frame.locator('b.silkflow-bionic')).toHaveCount(0)

    await page.getByRole('button', { name: '阅读设置' }).click()
    await page.getByRole('button', { name: '开', exact: true }).click()
    await expect(frame.locator('b.silkflow-bionic').first()).toBeVisible()

    await page.getByRole('button', { name: '关', exact: true }).click()
    await expect(frame.locator('b.silkflow-bionic')).toHaveCount(0)
  })
})
