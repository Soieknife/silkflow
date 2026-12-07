/**
 * Demo data seeder — exercises the real HTTP API against a local or remote Worker.
 *
 * Usage (with `wrangler dev` running on :8787):
 *   pnpm db:seed
 *   BASE_URL=https://silkflow.example.workers.dev pnpm db:seed
 *
 * Requires ADMIN_EMAILS to include `admin@silkflow.local` (the local .dev.vars
 * default) so the seeded curator gets the admin role. Idempotent: existing
 * books/submissions/reviews are reused instead of duplicated.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:8787'
const ADMIN = {
  email: process.env.SEED_ADMIN_EMAIL ?? 'admin@silkflow.local',
  name: process.env.SEED_ADMIN_NAME ?? '馆长',
  password: process.env.SEED_ADMIN_PASSWORD ?? 'silkflow123',
}
const READERS = [
  { email: 'momo@silkflow.local', name: '莫莫', password: 'silkflow123' },
  { email: 'lin@silkflow.local', name: '林小满', password: 'silkflow123' },
]

const DEMO_BOOKS = [
  {
    file: 'zhuyi-prose.epub',
    cover: 'zhuyi-prose.jpg',
    title: '朱自清散文选',
    author: '朱自清',
    category: 'essay',
    language: 'zh',
    tags: ['散文', '民国', '经典'],
    description:
      '收录《背影》《荷塘月色》《匆匆》三篇名作。写父亲的背影、月下的荷塘与流逝的时间，文字干净克制，适合在安静的夜里读。',
  },
  {
    file: 'alice.epub',
    cover: 'alice.jpg',
    title: "Alice's Adventures in Wonderland",
    author: 'Lewis Carroll',
    category: 'literature',
    language: 'en',
    tags: ['童话', '奇幻'],
    description:
      '英国作家刘易斯·卡罗尔 1865 年出版的童话：爱丽丝坠入兔子洞，遇见柴郡猫、疯帽匠与红心女王。语言游戏的典范，成年读者也能读出新意。',
  },
  {
    file: 'pride.epub',
    cover: 'pride.jpg',
    title: 'Pride and Prejudice',
    author: 'Jane Austen',
    category: 'literature',
    language: 'en',
    tags: ['爱情', '经典'],
    description:
      '简·奥斯汀最负盛名的小说。伊丽莎白与达西在误解与偏见中彼此靠近，机锋对话背后是对婚姻、阶级与自我认识的细致观察。',
  },
  {
    file: 'art-of-war.epub',
    cover: 'art-of-war.jpg',
    title: 'The Art of War',
    author: 'Sun Tzu',
    category: 'philosophy',
    language: 'en',
    tags: ['兵法', '战略'],
    description:
      '《孙子兵法》英译本，十三篇论谋略、形势与用间。篇幅短小，却常被当作决策与竞争的底层读物，适合反复翻阅。',
  },
  {
    file: 'metamorphosis.epub',
    cover: 'metamorphosis.jpg',
    title: 'The Metamorphosis',
    author: 'Franz Kafka',
    category: 'fiction',
    language: 'en',
    tags: ['卡夫卡', '中篇'],
    description:
      '格里高尔一觉醒来变成甲虫，家庭关系随之变形。卡夫卡用冷静的叙述写尽现代人的异化与孤独，是中篇小说里绕不开的一本。',
  },
]

const REVIEWS = [
  {
    book: 'zhuyi-prose.epub',
    by: 'momo@silkflow.local',
    rating: 5,
    content:
      '《背影》读了很多次还是会停下来。这个版本的排版很舒服，行距和字号都合适。',
  },
  {
    book: 'zhuyi-prose.epub',
    by: 'lin@silkflow.local',
    rating: 4,
    content: '适合睡前读两篇。朱自清的句子有种旧时代的耐心，现在很少见到了。',
  },
  {
    book: 'pride.epub',
    by: 'momo@silkflow.local',
    rating: 5,
    content: '每隔几年重读一次，对达西和伊丽莎白的理解都不一样。对话写得真好。',
  },
  {
    book: 'pride.epub',
    by: 'lin@silkflow.local',
    rating: 5,
    content: '前面有点慢，坚持过第三章就停不下来了。建议配合一杯茶。',
  },
  {
    book: 'alice.epub',
    by: 'momo@silkflow.local',
    rating: 5,
    content: '小时候当童话读，长大才发现里面全是语言游戏和数学梗。',
  },
  {
    book: 'alice.epub',
    by: 'lin@silkflow.local',
    rating: 4,
    content: '英文原文比译本好笑很多，尤其是公爵夫人那段。',
  },
  {
    book: 'art-of-war.epub',
    by: 'lin@silkflow.local',
    rating: 4,
    content: '篇幅很短，一小时能读完，但值得在遇到难题时再翻一翻。英译流畅。',
  },
  {
    book: 'metamorphosis.epub',
    by: 'momo@silkflow.local',
    rating: 4,
    content:
      '读的时候一直有种喘不过气的感觉。开头那句大概是文学史上最著名的开头之一。',
  },
]

class Client {
  constructor() {
    this.cookie = ''
  }

  async call(path, options = {}) {
    let lastError
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.callOnce(path, options)
      } catch (error) {
        lastError = error
        // Transient TLS/connection failures are common on long-haul links.
        await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)))
      }
    }
    throw lastError
  }

  async callOnce(path, { method = 'GET', body, raw, contentType } = {}) {
    const headers = { accept: 'application/json' }
    if (this.cookie) headers.cookie = this.cookie
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (contentType) headers['content-type'] = contentType

    const response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      redirect: 'manual',
    })
    const setCookie = response.headers.getSetCookie?.() ?? []
    if (setCookie.length > 0) {
      this.cookie = setCookie.map((value) => value.split(';')[0]).join('; ')
    }
    const text = await response.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }
    return { status: response.status, data }
  }

  async loginOrSignup(email, name, password) {
    let result = await this.call('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    })
    if (result.status === 200) return result.data.user
    result = await this.call('/api/auth/signup', {
      method: 'POST',
      body: { email, name, password },
    })
    if (result.status === 201 || result.status === 200) return result.data.user
    if (result.status === 409) {
      const retry = await this.call('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      if (retry.status === 200) return retry.data.user
    }
    throw new Error(
      `cannot authenticate ${email}: ${result.status} ${JSON.stringify(result.data)}`,
    )
  }

  async upload(filePath, kind) {
    const data = await fs.readFile(filePath)
    const contentType =
      kind === 'cover'
        ? filePath.endsWith('.png')
          ? 'image/png'
          : filePath.endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg'
        : 'application/epub+zip'
    return this.call(`/api/uploads?kind=${kind}`, {
      method: 'POST',
      raw: data,
      contentType,
    })
  }
}

async function main() {
  console.log(`seeding ${BASE}`)
  const admin = new Client()
  const adminUser = await admin.loginOrSignup(
    ADMIN.email,
    ADMIN.name,
    ADMIN.password,
  )
  console.log(`curator: ${adminUser.name} (${adminUser.role})`)

  const library = await admin.call('/api/books?pageSize=100')
  const existing = new Map(library.data.items.map((book) => [book.title, book]))

  const publicList = await admin.call('/api/public?pageSize=100')
  const publicTitles = new Set(publicList.data.items.map((book) => book.title))

  const bookIds = {}

  for (const book of DEMO_BOOKS) {
    let bookId = existing.get(book.title)?.id
    const epubPath = path.join('seed', 'epubs', book.file)
    const coverPath = path.join('seed', 'covers', book.cover)

    if (!bookId) {
      const uploaded = await admin.upload(epubPath, 'epub')
      if (uploaded.status !== 200)
        throw new Error(`upload failed: ${JSON.stringify(uploaded.data)}`)
      const cover = await admin.upload(coverPath, 'cover')
      if (cover.status !== 200)
        throw new Error(`cover failed: ${JSON.stringify(cover.data)}`)

      const created = await admin.call('/api/books', {
        method: 'POST',
        body: {
          uploadId: uploaded.data.uploadId,
          coverUploadId: cover.data.uploadId,
          title: book.title,
          author: book.author,
        },
      })
      if (created.status !== 201)
        throw new Error(`create failed: ${JSON.stringify(created.data)}`)
      bookId = created.data.book.id
      console.log(`uploaded: ${book.title}`)
    } else {
      console.log(`reused: ${book.title}`)
    }
    bookIds[book.file] = bookId

    const row = library.data.items.find((item) => item.id === bookId)
    if (!row?.publicBookId && !publicTitles.has(book.title)) {
      const submitted = await admin.call('/api/submissions', {
        method: 'POST',
        body: {
          bookId,
          description: book.description,
          category: book.category,
          language: book.language,
          tags: book.tags,
        },
      })
      if (submitted.status !== 201) {
        console.warn(
          `submit skipped (${submitted.status}):`,
          submitted.data?.message,
        )
        continue
      }
      const approved = await admin.call(
        `/api/admin/submissions/${submitted.data.submission.id}/approve`,
        {
          method: 'POST',
          body: { note: '欢迎上架' },
        },
      )
      if (approved.status !== 200)
        throw new Error(`approve failed: ${JSON.stringify(approved.data)}`)
      console.log(`published: ${book.title}`)
    }
  }

  // Give the curator a "continue reading" card on the shelf.
  const proseId = bookIds['zhuyi-prose.epub']
  if (proseId) {
    await admin.call(`/api/books/${proseId}/progress`, {
      method: 'PATCH',
      body: { cfi: 'epubcfi(/6/8!/4/2/2)', percentage: 0.68 },
    })
  }

  // Readers add everything to their own shelves, then leave reviews.
  for (const reader of READERS) {
    const client = new Client()
    const user = await client.loginOrSignup(
      reader.email,
      reader.name,
      reader.password,
    )
    const catalog = await client.call('/api/public?pageSize=100')
    const sheets = new Map()
    for (const item of catalog.data.items) {
      const added = await client.call(`/api/public/${item.id}/add`, {
        method: 'POST',
      })
      if (added.status === 200 || added.status === 201)
        sheets.set(item.title, added.data.book)
    }

    for (const review of REVIEWS.filter((entry) => entry.by === reader.email)) {
      const book = DEMO_BOOKS.find((entry) => entry.file === review.book)
      const publicBook = catalog.data.items.find(
        (item) => item.title === book.title,
      )
      if (!publicBook) continue
      const created = await client.call(
        `/api/public/${publicBook.id}/reviews`,
        {
          method: 'POST',
          body: { rating: review.rating, content: review.content },
        },
      )
      if (created.status === 201)
        console.log(`review by ${user.name}: ${book.title}`)
      else if (created.status !== 409)
        console.warn('review skipped:', created.data?.message)
    }

    // Give the demo some reading history.
    const prose = sheets.get('朱自清散文选')
    if (prose) {
      await client.call(`/api/books/${prose.id}/progress`, {
        method: 'PATCH',
        body: {
          cfi: 'epubcfi(/6/6[text/01-1.xhtml]!/4/2/2)',
          percentage: reader.email.startsWith('momo') ? 0.12 : 0.06,
        },
      })
    }
    const finished = sheets.get('The Metamorphosis')
    if (finished && reader.email.startsWith('lin')) {
      await client.call(`/api/books/${finished.id}/progress`, {
        method: 'PATCH',
        body: { cfi: 'epubcfi(/6/10!/4/2/2)', percentage: 1 },
      })
    }
    console.log(`library ready for ${user.name}`)
  }

  // One submission stays pending so the moderation queue is not empty.
  const momo = new Client()
  await momo.loginOrSignup(
    READERS[0].email,
    READERS[0].name,
    READERS[0].password,
  )
  const pendingTitle = '桃花源记 · 陋室铭'
  const momoLibrary = await momo.call('/api/books?pageSize=100')
  let pendingBook = momoLibrary.data.items.find(
    (item) => item.title === pendingTitle,
  )
  if (!pendingBook) {
    const uploaded = await momo.upload(
      path.join('seed', 'epubs', 'taohuayuan.epub'),
      'epub',
    )
    const cover = await momo.upload(
      path.join('seed', 'covers', 'taohuayuan.jpg'),
      'cover',
    )
    const created = await momo.call('/api/books', {
      method: 'POST',
      body: {
        uploadId: uploaded.data.uploadId,
        coverUploadId: cover.status === 200 ? cover.data.uploadId : undefined,
        title: pendingTitle,
        author: '陶渊明 / 刘禹锡',
      },
    })
    if (created.status !== 201)
      throw new Error(`pending upload failed: ${JSON.stringify(created.data)}`)
    pendingBook = created.data.book
    console.log(`uploaded (pending demo): ${pendingTitle}`)
  }
  if (!pendingBook.publicBookId) {
    const submitted = await momo.call('/api/submissions', {
      method: 'POST',
      body: {
        bookId: pendingBook.id,
        description:
          '两篇短小的古文名篇：一篇讲误入桃花源的奇遇，一篇写陋室中的自处。适合作为文言入门的轻松读物。',
        category: 'essay',
        language: 'zh',
        tags: ['古文', '短篇'],
      },
    })
    if (submitted.status === 201)
      console.log(`queued for review: ${pendingTitle}`)
    else if (submitted.status !== 409)
      console.warn('pending submit skipped:', submitted.data?.message)
  }

  const overview = await admin.call('/api/admin/overview')
  console.log(
    'stats:',
    JSON.stringify({
      users: overview.data.users,
      books: overview.data.books,
      publicBooks: overview.data.publicBooks,
      reviews: overview.data.reviews,
      pending: overview.data.pendingSubmissions,
    }),
  )
  console.log('seed complete')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
