# SilkReader · Cloud Reader

A small, quiet reading room for EPUB books, running on Cloudflare Workers with Alibaba Cloud OSS for books:

- **Upload to the cloud.** Drop an EPUB in the browser; it goes straight to Alibaba Cloud OSS and shows up in your library from any device.
- **Progress lives in the cloud.** Every page turn is synced to D1 (with a local fallback), so you can close the laptop and continue on your phone.
- **A shared public library.** Readers submit books, an admin reviews them, and approved titles can be added to anyone's shelf in one click.
- **Reviews.** Every signed-in reader can leave one rating + review per public book, and edit it later.
- **Simple by design.** One reading pane, a table of contents, bookmarks, three themes, adjustable type. No feeds, no ads, no tracking.

This app replaced the previous Next.js/Vercel implementation (`apps/reader` v1) in December 2025. See [docs/cloudflare-migration.md](../../docs/cloudflare-migration.md) for the full migration record.

---

## Stack

| Layer         | Technology                                                    | Notes                                                               |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------- |
| Web client    | React 18 + Vite 5 + React Router                              | Static SPA, no SSR, ~110 kB JS + 345 kB epub.js                     |
| Edge API      | Cloudflare Workers + Hono                                     | One Worker serves `/api/*` and the static assets                    |
| Database      | Cloudflare D1 (SQLite)                                        | Users, sessions, books, public catalog, reviews, reports, audit log |
| File storage  | Alibaba Cloud OSS (`silkreader-library`, cn-beijing)          | EPUB bodies + covers; browser uses short-lived presigned URLs       |
| Auth          | Email + password, PBKDF2-SHA256 (100k), hashed session tokens | HttpOnly `SameSite=Lax` cookie, 30-day sessions                     |
| Reader engine | vendored `@silkflow/epubjs`                                   | Iframe rendition, CFI position, paginated or scrolled               |
| Tests         | Vitest (unit) + Playwright (e2e, real workerd)                | 14 unit + 30 end-to-end tests                                       |

```
Browser (React SPA)
  │  fetch /api/*  (same-origin cookie)
  ▼
Cloudflare Worker (Hono)
  ├── D1  (SQLite: users, books, public_books, reviews, bookmarks, reports, audit)
  ├── OSS (users/{id}/books/*.epub, covers, public/*.epub)
  └── Static Assets (dist/, SPA fallback, _headers)
```

## Layout

```
apps/reader/
├── src/                 React SPA
│   ├── pages/           Landing, Auth, Library, Upload, Reader, Public, PublicDetail,
│   │                    Submissions, Settings, Admin, About, NotFound
│   ├── components/      AppShell, UI kit, BookCard, BookCover, PublishDialog, guards
│   ├── reader/engine.ts epub.js wrapper: location reporting, themes, tap zones, TOC
│   ├── lib/             api client, auth/settings/toast contexts, formatting hooks
│   └── styles.css       design tokens (light/dark) + component styles
├── worker/              Hono API
│   ├── routes/          auth, me, books, uploads, public, submissions, reviews, reports, admin
│   ├── lib/             password, session, storage, rate limit, validation, serialization
│   └── index.ts         middleware, error handling, cron maintenance
├── shared/              types + constants shared by client and Worker
├── migrations/          D1 migrations (0001_init.sql)
├── scripts/             seed + screenshot helpers
├── seed/                demo EPUBs/covers and the scripts that build them
├── tests/               unit (Vitest) and e2e (Playwright)
├── public/              favicon, PWA manifest, service worker, `_headers`
└── wrangler.jsonc       bindings, vars, cron
```

## Quick start

Prerequisites: Node 20+, pnpm 10+, and (for deployment) a Cloudflare account.

```bash
pnpm install

cd apps/reader
cp .dev.vars.example .dev.vars        # local-only vars; ADMIN_EMAILS makes you admin
pnpm db:migrate                       # create the local D1 schema
pnpm db:seed                          # demo books, readers and one pending submission

pnpm dev                              # wrangler dev (:8787) + Vite (:7127) in parallel
```

Open <http://127.0.0.1:7127>. Seeded accounts (local only):

| Role            | Email                  | Password      |
| --------------- | ---------------------- | ------------- |
| Admin / curator | `admin@silkflow.local` | `silkflow123` |
| Reader          | `momo@silkflow.local`  | `silkflow123` |
| Reader          | `lin@silkflow.local`   | `silkflow123` |

`ADMIN_EMAILS` in `.dev.vars` promotes matching accounts on signup or login **in development only**. Without email verification, trusting an address on a public deployment would let anyone squat the admin email, so production ignores it — promote the real account with SQL instead:

```bash
wrangler d1 execute DB --remote \
  --command "UPDATE users SET role = 'admin' WHERE email_normalized = 'you@example.com'"
```

## Scripts

| Command                                 | What it does                                               |
| --------------------------------------- | ---------------------------------------------------------- |
| `pnpm dev`                              | Worker on `:8787` + Vite HMR on `:7127` (proxying `/api`)  |
| `pnpm dev:api` / `pnpm dev:web`         | Run either half alone                                      |
| `pnpm build`                            | Production SPA build into `dist/`                          |
| `pnpm preview`                          | Build, then serve `dist/` + API through workerd on `:8787` |
| `pnpm deploy`                           | Build and `wrangler deploy`                                |
| `pnpm typecheck`                        | TypeScript for the SPA and the Worker                      |
| `pnpm test`                             | Vitest unit tests (hashing, validation, serialization)     |
| `pnpm test:e2e`                         | Playwright suite against a running Worker                  |
| `pnpm db:migrate` / `db:migrate:remote` | Apply D1 migrations locally / on Cloudflare                |
| `pnpm db:seed`                          | Idempotent demo data through the public API                |

To seed a deployed instance, point it at the real admin account (the production
build ignores `ADMIN_EMAILS`):

```bash
BASE_URL=https://reader.qaqan.cn \
SEED_ADMIN_EMAIL=you@example.com \
SEED_ADMIN_PASSWORD='…' \
SEED_ADMIN_NAME='馆长' \
pnpm db:seed
```

Demo readers are created with the password `silkflow123`; delete or rotate them
after using the demo data.

## API

All endpoints are under `/api`, JSON in/out, session cookie auth. Errors are `{ error, message, field? }` with proper status codes.

| Area           | Endpoints                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Auth           | `POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/session`                                                         |
| Account        | `GET /me`, `PATCH /me`, `POST /me/password`, `DELETE /me`, `GET/PUT /me/settings`                                                         |
| Library        | `GET/POST /books`, `GET/PATCH/DELETE /books/:id`, `PATCH /books/:id/progress`, `GET /books/:id/file`, `GET /books/:id/cover`              |
| Bookmarks      | `GET/POST /books/:id/bookmarks`, `DELETE /books/:id/bookmarks/:bookmarkId`                                                                |
| Uploads        | `POST /uploads` (streamed body), `POST /uploads/direct` (OSS presigned PUT)                                                               |
| Public library | `GET /public`, `GET /public/:id`, `GET /public/:id/cover`, `GET /public/:id/file`, `POST /public/:id/add`, `GET/POST /public/:id/reviews` |
| Reviews        | `PATCH/DELETE /reviews/:id`, `POST /reviews/:id/visibility` (admin)                                                                       |
| Submissions    | `POST /submissions`, `GET /submissions/mine`, `DELETE /submissions/:id`                                                                   |
| Reports        | `POST /reports`                                                                                                                           |
| Admin          | `GET /admin/overview`, `/admin/submissions…` (approve/reject/remove/file/cover), `/admin/users`, `/admin/reports`, `/admin/audit`         |
| Health         | `GET /health`                                                                                                                             |

Uploads are two-step: stream the file to staging, then reference the upload id when creating the book. This keeps EPUB bytes out of JSON and enables browser progress reporting.

## Data model (D1)

| Table           | Purpose                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `users`         | account, role (`user`/`admin`), status (`active`/`banned`), password hash                        |
| `sessions`      | SHA-256 hash of the session token, expiry, UA/IP                                                 |
| `user_settings` | reader preferences JSON (theme, type scale, flow, app theme)                                     |
| `books`         | one row per user shelf item: title/author, OSS keys, progress (`0..1`), CFI, status              |
| `public_books`  | public catalog + moderation state (`pending`/`approved`/`rejected`/`removed`), rating aggregates |
| `reviews`       | one visible rating/review per user per public book                                               |
| `bookmarks`     | location bookmarks (CFI + label + percentage)                                                    |
| `reports`       | user reports on reviews/books/users                                                              |
| `rate_limits`   | fixed-window counters for auth/upload/review/report                                              |
| `audit_logs`    | admin and account actions                                                                        |

Files are stored at:

```
staging/{userId}/{uploadId}.{ext}     temporary uploads (cleaned nightly)
users/{userId}/books/{bookId}.epub    private shelf file
users/{userId}/covers/{bookId}.{ext}  private cover
public/{publicBookId}.epub            reviewed public file (shared by readers)
public/{publicBookId}-cover.{ext}
```

Adding a public book to a shelf references the public object instead of copying it (`books.shared = 1`), so a takedown never breaks readers who already added the book.

## Security model

- Passwords: PBKDF2-SHA256, 100,000 iterations, per-user salt. The iteration count is stored in each hash, so older/lower counts keep verifying; changing a password re-hashes at the current count. 210k was measured to exceed the CPU budget of the current Workers plan (100k works, 150k returns 500); raise the constant and move to Workers Paid if you need a higher factor.
- Sessions: 32-byte random token, only its SHA-256 is stored; `HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`, 30 days. Password change revokes all other sessions.
- CSRF: mutating requests with an `Origin` header must match the Worker origin; cookies are `SameSite=Lax`.
- Authorization: every book/review/upload query is scoped by `user_id`; non-owner file requests return `404` (no existence leak). Admin endpoints require `role = 'admin'`.
- Uploads: size + MIME allow-list, ZIP signature sniffing, per-user storage quota, hourly upload limit.
- Rate limits: signup 30/h/IP, login 30/15min/IP+email, uploads 30/h/user, reviews 20/h/user, reports 10/h/user.
- Headers: CSP (allows blob styles/frames needed by epub.js), `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, restrictive Permissions-Policy.
- Content safety: public submissions require admin approval; duplicate files are rejected by content hash; reports and takedowns are audited.

## Deploying to Cloudflare

One-time setup:

```bash
cd apps/reader
npx wrangler login

# 1. Database
npx wrangler d1 create silkflow
# copy the database_id into wrangler.jsonc

# 2. Object storage (Alibaba Cloud OSS)
#    Create a private bucket (for this deployment: silkreader-library / cn-beijing).
#    Set bucket CORS: GET, HEAD, PUT for the reader origins.
pnpm exec wrangler secret put OSS_ACCESS_KEY_ID
pnpm exec wrangler secret put OSS_ACCESS_KEY_SECRET
#    OSS_BUCKET / OSS_ENDPOINT / STORAGE_DRIVER live in wrangler.jsonc.

# 3. Production vars — leave ADMIN_EMAILS empty; promote the admin via D1 after they sign up
#    edit `vars` in wrangler.jsonc (they are public, do not put secrets there)

# 4. Schema
pnpm db:migrate:remote

# 5. Ship
pnpm deploy
```

Every later release is `pnpm deploy` (or the GitHub Actions workflow). The Worker is served on `qaqan.cn`, `www.qaqan.cn` and `reader.qaqan.cn`; HTTPS and the cookie `Secure` flag work automatically.

`wrangler.jsonc` also configures a nightly cron (`17 3 * * *`) that deletes abandoned staging uploads, expired sessions and stale rate-limit rows.

### CI/CD

- `.github/workflows/ci.yml` — typecheck, unit tests, build, then Playwright against a local workerd (with migrations + seed).
- `.github/workflows/deploy.yml` — on `main` (and manual dispatch): build, `wrangler deploy`, then smoke-test `/api/health`.
  Required repository secrets: `CLOUDFLARE_API_TOKEN` (Workers Scripts edit) and `CLOUDFLARE_ACCOUNT_ID`; OSS credentials are Worker secrets, never committed.
  The CI token has no D1 permission: D1 migrations are applied manually with a D1-enabled token (`pnpm db:migrate:remote`). If a push changes `apps/reader/migrations/**`, the workflow fails loudly instead of deploying against an old schema.

## Operations

- **Moderation:** `/admin` → 书库审核. Approve to publish, reject with a reason (file is deleted, author sees the note in 我的投稿), or 下架 an approved title. Every action is written to the audit log.
- **Users:** ban/unban and promote/demote admins. The last active admin cannot be removed or banned.
- **Backups:** D1 has 30-day Time Travel; additionally run `wrangler d1 export silkflow --remote --output backup.sql` on a schedule. OSS objects are immutable per key; enable OSS versioning or copy the bucket with `ossutil` if you need long-term archives.
- **Storage:** a per-user quota (`MAX_STORAGE_MB`, default 2 GB) is enforced at book creation; total bucket usage is shown in `/admin` 概览.
- **Observability:** Workers Logs are enabled (`observability.enabled`); every API error logs a request id that is also returned as `x-request-id`.
- **Cron:** runs at 03:17 UTC; trigger manually with `curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled"` in local dev.

## Testing

```bash
pnpm test        # unit: hashing, validation, serialization, utils
pnpm build
pnpm test:e2e    # 30 Playwright tests against workerd (auth, upload, reader sync,
                 # bookmarks, mobile reading, reviews, moderation, access control)
```

E2E expects migrations + seed to have run locally (the suite creates its own users and unique EPUBs on top). `BASE_URL=https://…` runs the same suite against a deployed instance.

`scripts/recon.mjs` captures desktop/mobile screenshots of every screen into `screenshots/` for visual review.

## Known limits / roadmap

- **Email verification & password reset** need Cloudflare Email Service or an email provider; currently accounts are activated immediately and passwords can be changed from settings. Add before opening signup to the public internet.
- **SEO** — the public library is a SPA; social previews use a static card. Server-rendering `/public/:id` or adding prerendered pages is the next step if organic discovery matters.
- **Search** uses `LIKE` (fine to ~10k titles). Add D1 FTS5 when the catalog grows.
- **Highlights/annotations** were intentionally dropped in the v1→v2 simplification; bookmarks retain the “come back to this spot” use case.
- **Localisation** ships Chinese only; strings are centralised in components for a future i18n pass.
