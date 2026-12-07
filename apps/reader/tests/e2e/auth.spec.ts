import { expect, test } from '@playwright/test'

import { uniqueEmail } from './helpers'

test.describe('账号与访问控制', () => {
  test('未登录访问书房会跳转到登录页', async ({ page }) => {
    await page.goto('/library')
    await expect(page).toHaveURL(/\/login\?next=%2Flibrary/)
    await expect(page.getByLabel('邮箱', { exact: true })).toBeVisible()
  })

  test('注册后进入空书房，退出再登录', async ({ page }) => {
    const email = uniqueEmail('signup')

    await page.goto('/signup')
    await page.getByLabel('昵称', { exact: true }).fill('夜读人')
    await page.getByLabel('邮箱', { exact: true }).fill(email)
    await page.getByLabel('密码', { exact: true }).fill('silkflow123')
    await page.getByRole('button', { name: '注册', exact: true }).click()

    await expect(page).toHaveURL(/\/library/)
    await expect(page.locator('.empty')).toBeVisible()

    await page.locator('.user-trigger').click()
    await page.getByRole('menuitem', { name: '退出' }).click()
    await expect(page).toHaveURL(/\/login/)

    await page.getByLabel('邮箱', { exact: true }).fill(email)
    await page.getByLabel('密码', { exact: true }).fill('silkflow123')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page).toHaveURL(/\/library/)
    await expect(page.locator('.user-trigger')).toBeVisible()
  })

  test('密码错误时给出明确提示且不登录', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('邮箱', { exact: true }).fill('lin@silkflow.local')
    await page.getByLabel('密码', { exact: true }).fill('wrong-password-123')
    await page.getByRole('button', { name: '登录', exact: true }).click()

    await expect(page.getByText('邮箱或密码不正确')).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
  })

  test('普通读者看不到管理后台', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('邮箱', { exact: true }).fill('lin@silkflow.local')
    await page.getByLabel('密码', { exact: true }).fill('silkflow123')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.waitForURL('**/library')

    await page.goto('/admin')
    await expect(page.locator('.empty')).toBeVisible()
    await expect(page.locator('.stat-card')).toHaveCount(0)
  })
})
