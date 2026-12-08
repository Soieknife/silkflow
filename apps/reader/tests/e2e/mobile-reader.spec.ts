import { expect, test } from '@playwright/test'

import { loginViaUi, resetProgress } from './helpers'

test.describe('手机阅读体验', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })

  async function openBook(page: import('@playwright/test').Page) {
    await loginViaUi(page, 'lin@silkflow.local', 'silkflow123')
    await page.goto('/library')
    await resetProgress(page, '朱自清散文选')
    await page
      .locator('.book-card', { hasText: '朱自清散文选' })
      .locator('.book-card-open')
      .click()
    await page.waitForSelector('.reader-canvas iframe', { timeout: 30_000 })
    await page.waitForTimeout(1200)
  }

  test('翻页模式左右点击方向正确且没有横向滚动', async ({ page }) => {
    await openBook(page)

    await page.getByRole('button', { name: '阅读设置' }).click()
    await page.getByRole('button', { name: '翻页', exact: true }).click()
    await page.waitForTimeout(1500)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)

    const scrollLeft = () =>
      page.evaluate(
        () => document.querySelector('.epub-container')?.scrollLeft ?? 0,
      )
    const start = await scrollLeft()

    await page.touchscreen.tap(340, 420)
    await page.waitForTimeout(800)
    const afterRight = await scrollLeft()
    expect(afterRight).toBeGreaterThan(start)

    await page.touchscreen.tap(40, 420)
    await page.waitForTimeout(800)
    expect(await scrollLeft()).toBe(start)

    const widths = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }))
    expect(widths.page).toBe(widths.viewport)
  })

  test('滚动模式到底自动进入下一章，点击不会跳章', async ({ page }) => {
    await openBook(page)

    await page.getByRole('button', { name: '阅读设置' }).click()
    await page.getByRole('button', { name: '滚动', exact: true }).click()
    await page.waitForTimeout(2000)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)

    const before = await page.evaluate(() => {
      const element = document.querySelector('.epub-container')
      if (element) {
        element.scrollTop = element.scrollHeight
        element.dispatchEvent(new Event('scroll', { bubbles: true }))
      }
      return {
        chapter: document.querySelector('.reader-title span')?.textContent,
        height: element?.scrollHeight ?? 0,
        iframes: document.querySelectorAll('.reader-canvas iframe').length,
      }
    })

    await expect
      .poll(
        () =>
          page.evaluate(
            (initial) => {
              const element = document.querySelector('.epub-container')
              const height = element?.scrollHeight ?? 0
              const iframes = document.querySelectorAll(
                '.reader-canvas iframe',
              ).length
              return height > initial.height || iframes > initial.iframes
            },
            { height: before.height, iframes: before.iframes },
          ),
        { timeout: 12_000 },
      )
      .toBe(true)

    const after = await page.evaluate(() => ({
      height: document.querySelector('.epub-container')?.scrollHeight ?? 0,
      iframes: document.querySelectorAll('.reader-canvas iframe').length,
      chapter: document.querySelector('.reader-title span')?.textContent ?? '',
    }))
    expect(after.height > before.height || after.iframes > before.iframes).toBe(
      true,
    )

    const chapterBeforeTap = after.chapter
    await page.touchscreen.tap(340, 420)
    await page.waitForTimeout(500)
    expect(
      await page.evaluate(
        () => document.querySelector('.reader-title span')?.textContent,
      ),
    ).toBe(chapterBeforeTap)

    const widths = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }))
    expect(widths.page).toBe(widths.viewport)
  })
})
