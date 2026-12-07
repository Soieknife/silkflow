import { chromium } from '@playwright/test'
import fs from 'node:fs/promises'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8787'
const ACCOUNT = { email: 'admin@silkflow.local', password: 'silkflow123' }
const out = 'screenshots'
await fs.mkdir(out, { recursive: true })

const browser = await chromium.launch()
const problems = []

async function makePage(viewport) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  page.on('console', (msg) => {
    if (msg.type() === 'error')
      problems.push(`console: ${msg.text().slice(0, 160)}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  return page
}

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type=email]', ACCOUNT.email)
  await page.fill('input[type=password]', ACCOUNT.password)
  await page.click('button[type=submit]')
  await page.waitForURL('**/library', { timeout: 15000 })
  await page.waitForTimeout(600)
}

const page = await makePage({ width: 1360, height: 900 })

await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
await page.screenshot({ path: `${out}/01-landing.png`, fullPage: true })

await page.goto(`${BASE}/public`, { waitUntil: 'networkidle' })
await page.waitForSelector('.public-card')
await page.screenshot({ path: `${out}/02-public.png`, fullPage: true })

await page.locator('.public-card-title').first().click()
await page.waitForURL('**/public/**', { timeout: 15000 })
await page.waitForSelector('.detail-hero')
await page.waitForTimeout(600)
await page.screenshot({ path: `${out}/03-detail.png`, fullPage: true })

await login(page)
await page.screenshot({ path: `${out}/04-library.png`, fullPage: true })

await page.goto(`${BASE}/public`, { waitUntil: 'networkidle' })
await page.locator('.public-card-title').first().click()
await page.waitForURL('**/public/**')
await page.waitForSelector('.review-composer')
await page.waitForTimeout(600)
await page.screenshot({
  path: `${out}/03b-detail-signed-in.png`,
  fullPage: true,
})

await page.goto(`${BASE}/upload`, { waitUntil: 'networkidle' })
await page.screenshot({ path: `${out}/05-upload.png`, fullPage: true })

// Open the Chinese book in the reader
await page.goto(`${BASE}/library`, { waitUntil: 'networkidle' })
const chinese = page
  .locator('.book-card', { hasText: '朱自清散文选' })
  .locator('.book-card-open')
  .first()
await chinese.click()
await page.waitForURL('**/read/**', { timeout: 15000 })
await page.waitForTimeout(4000)
await page.screenshot({ path: `${out}/06-reader.png`, fullPage: true })

await page.click('button[aria-label="阅读设置"]')
await page.waitForTimeout(500)
await page.screenshot({ path: `${out}/07-reader-settings.png`, fullPage: true })
await page.keyboard.press('Escape')

await page.click('button[aria-label="目录与书签"]')
await page.waitForTimeout(500)
await page.screenshot({ path: `${out}/08-reader-toc.png`, fullPage: true })
await page.keyboard.press('Escape')

await page.goto(`${BASE}/settings`, { waitUntil: 'networkidle' })
await page.screenshot({ path: `${out}/09-settings.png`, fullPage: true })

await page.goto(`${BASE}/submissions`, { waitUntil: 'networkidle' })
await page.screenshot({ path: `${out}/10-submissions.png`, fullPage: true })

await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' })
await page.waitForSelector('.stat-card')
await page.screenshot({ path: `${out}/11-admin-overview.png`, fullPage: true })
await page.getByRole('tab', { name: /书库审核/ }).click()
await page.waitForTimeout(600)
await page.screenshot({
  path: `${out}/12-admin-moderation.png`,
  fullPage: true,
})

// Dark mode
await page.goto(`${BASE}/library`, { waitUntil: 'networkidle' })
await page.click('button[aria-label="切换到深色"]')
await page.waitForTimeout(500)
await page.screenshot({ path: `${out}/13-library-dark.png`, fullPage: true })
await page.click('button[aria-label="切换到浅色"]')

// Mobile
const mobile = await makePage({ width: 390, height: 844 })
await login(mobile)
await mobile.screenshot({
  path: `${out}/14-mobile-library.png`,
  fullPage: true,
})
await mobile.goto(`${BASE}/public`, { waitUntil: 'networkidle' })
await mobile.screenshot({ path: `${out}/15-mobile-public.png`, fullPage: true })
await mobile.goto(`${BASE}/library`, { waitUntil: 'networkidle' })
await mobile.locator('.book-card-open').first().click()
await mobile.waitForURL('**/read/**')
await mobile.waitForTimeout(3500)
await mobile.screenshot({ path: `${out}/16-mobile-reader.png` })

console.log('PROBLEMS:', problems.length ? `\n${problems.join('\n')}` : 'none')
await browser.close()
