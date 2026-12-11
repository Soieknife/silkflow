import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { expect, type APIRequestContext, type Page } from '@playwright/test'
import JSZip from 'jszip'

export const ADMIN = {
  email: 'admin@silkflow.local',
  name: '馆长',
  password: 'silkflow123',
}

/** Account created by `pnpm db:seed`. */
export const READER = {
  email: 'lin@silkflow.local',
  name: '林小满',
  password: 'silkflow123',
}

export const EPUB = path.join('seed', 'epubs', 'art-of-war.epub')
export const EPUB_CN = path.join('seed', 'epubs', 'zhuyi-prose.epub')
export const COVER_CN = path.join('seed', 'covers', 'zhuyi-prose.jpg')

export function uniqueEmail(prefix = 'reader') {
  const random = Math.random().toString(36).slice(2, 7)
  return `${prefix}.${Date.now()}.${random}@silkflow.test`
}

export async function loginViaUi(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('邮箱', { exact: true }).fill(email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.waitForURL('**/library')
}

export async function signupViaUi(
  page: Page,
  input: { email: string; name: string; password: string },
) {
  await page.goto('/signup')
  await page.getByLabel('昵称', { exact: true }).fill(input.name)
  await page.getByLabel('邮箱', { exact: true }).fill(input.email)
  await page.getByLabel('密码', { exact: true }).fill(input.password)
  await page.getByRole('button', { name: '注册', exact: true }).click()
  await page.waitForURL('**/library')
}

/* -------------------------------------------------------------------- API */

async function expectOk(
  response: Awaited<ReturnType<APIRequestContext['post']>>,
  action: string,
) {
  if (!response.ok()) {
    throw new Error(
      `${action} failed: ${response.status()} ${await response.text()}`,
    )
  }
  return response
}

export async function apiSignup(
  request: APIRequestContext,
  input: { email: string; name: string; password?: string },
) {
  const response = await request.post('/api/auth/signup', {
    data: {
      email: input.email,
      name: input.name,
      password: input.password ?? 'silkflow123',
    },
  })
  await expectOk(response, 'signup')
  return (await response.json()) as { user: { id: string; email: string } }
}

export async function apiLogin(
  request: APIRequestContext,
  email: string,
  password = 'silkflow123',
) {
  const response = await request.post('/api/auth/login', {
    data: { email, password },
  })
  await expectOk(response, 'login')
}

async function uploadRaw(
  request: APIRequestContext,
  kind: 'epub' | 'cover',
  filePath: string,
  contentType: string,
) {
  const data = await fs.readFile(filePath)
  const response = await request.post(`/api/uploads?kind=${kind}`, {
    data,
    headers: { 'content-type': contentType },
  })
  await expectOk(response, `upload ${filePath}`)
  return (await response.json()) as { uploadId: string; size: number }
}

/**
 * Copies a demo EPUB and injects a unique marker file so content-hash dedupe
 * (which protects the public library) does not reject repeated test runs.
 */
export async function makeUniqueEpub(source: string = EPUB): Promise<string> {
  const data = await fs.readFile(source)
  const zip = await JSZip.loadAsync(data)
  zip.file(
    'META-INF/silkflow-e2e.txt',
    `silkflow e2e ${Date.now()} ${Math.random()}`,
  )
  const buffer = await zip.generateAsync({ type: 'nodebuffer' })
  const file = path.join(
    os.tmpdir(),
    `silkflow-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.epub`,
  )
  await fs.writeFile(file, buffer)
  return file
}

/** A Chinese EPUB with a cross-chapter footnote link for popup tests. */
export async function makeFootnoteEpub(): Promise<string> {
  const zip = await JSZip.loadAsync(await fs.readFile(EPUB_CN))
  const names = Object.keys(zip.files)
  const chapter1 = names.find((name) => /text\/01-1\.xhtml$/.test(name))
  const chapter2 = names.find((name) => /text\/02-2\.xhtml$/.test(name))
  if (!chapter1 || !chapter2) throw new Error('unexpected EPUB layout')

  let first = (await zip.file(chapter1)!.async('string')).replace(
    '我与父亲不相见已二年馀了',
    '我与父亲不相见已二年馀了<a class="noteref" role="doc-noteref" href="02-2.xhtml#note-1">[1]</a>',
  )
  if (!first.includes('class="noteref"')) {
    first = first.replace(
      '</p>',
      '<a class="noteref" role="doc-noteref" href="02-2.xhtml#note-1">[1]</a></p>',
    )
  }
  zip.file(chapter1, first)

  const second = (await zip.file(chapter2)!.async('string')).replace(
    '</body>',
    '<aside class="footnote" id="note-1" role="doc-footnote"><p>这是测试脚注：父亲的爱藏在背影里。</p></aside></body>',
  )
  zip.file(chapter2, second)

  const buffer = await zip.generateAsync({ type: 'nodebuffer' })
  const file = path.join(
    os.tmpdir(),
    `silkflow-footnote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.epub`,
  )
  await fs.writeFile(file, buffer)
  return file
}

export async function createBookViaApi(
  request: APIRequestContext,
  input: { file?: string; cover?: string; title: string; author?: string },
): Promise<{ id: string; title: string }> {
  const uniqueFile = await makeUniqueEpub(input.file ?? EPUB)
  const epub = await uploadRaw(
    request,
    'epub',
    uniqueFile,
    'application/epub+zip',
  )
  let coverUploadId: string | undefined
  if (input.cover) {
    const cover = await uploadRaw(request, 'cover', input.cover, 'image/jpeg')
    coverUploadId = cover.uploadId
  }
  const response = await request.post('/api/books', {
    data: {
      uploadId: epub.uploadId,
      coverUploadId,
      title: input.title,
      author: input.author,
    },
  })
  await expectOk(response, 'create book')
  const payload = (await response.json()) as {
    book: { id: string; title: string }
  }
  await fs.unlink(uniqueFile).catch(() => undefined)
  return payload.book
}

export async function submitViaApi(
  request: APIRequestContext,
  book: { id: string; title: string },
  overrides: Partial<{
    description: string
    category: string
    language: string
    tags: string[]
  }> = {},
) {
  const response = await request.post('/api/submissions', {
    data: {
      bookId: book.id,
      description:
        overrides.description ??
        '这是一本用于端到端测试的书籍，简介长度需要满足至少二十个字的要求，内容真实可读。',
      category: overrides.category ?? 'literature',
      language: overrides.language ?? 'zh',
      tags: overrides.tags ?? ['测试'],
    },
  })
  await expectOk(response, 'submit')
  return (await response.json()) as {
    submission: { id: string; title: string; status: string }
  }
}

export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator('.toast', { hasText: text }).first()).toBeVisible()
}

/** Resets a book to "unread" so reader tests start from a known position. */
export async function resetProgress(page: Page, title: string) {
  const response = await page.request.get(
    `/api/books?pageSize=100&q=${encodeURIComponent(title)}`,
  )
  const payload = (await response.json()) as {
    items: { id: string; title: string }[]
  }
  const book = payload.items.find((item) => item.title === title)
  if (!book) throw new Error(`book not found: ${title}`)
  await page.request.patch(`/api/books/${book.id}`, {
    data: { status: 'unread' },
  })
  return book
}

/** First non-empty paragraph text from the reader iframe. */
export async function readerText(page: Page): Promise<string> {
  await expect(page.locator('.reader-canvas iframe').first()).toBeVisible({
    timeout: 25_000,
  })
  const frames = page.frames().filter((frame) => frame !== page.mainFrame())
  const texts = await Promise.all(
    frames.map((frame) =>
      frame
        .locator('body')
        .innerText()
        .catch(() => ''),
    ),
  )
  return texts.join('\n').trim()
}
