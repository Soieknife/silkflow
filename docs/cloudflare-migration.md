# Migrating SilkReader to Cloudflare

**Status:** implemented and verified (December 2025). This document records what changed, why, how the data maps, and what to check before going live.

## 1. Why migrate

The v1 reader ran on Vercel: Next.js 15 App Router, Auth.js with SilkPortal SSO, Drizzle + Vercel Postgres, Vercel Blob, and Dexie (IndexedDB) as the local-first store. It worked, but had systemic friction:

- **Two sources of truth.** Books lived in IndexedDB and were mirrored to Postgres/Blob only when the user clicked "upload". New devices could only recover the books that had been mirrored.
- **Reader complexity nobody asked for.** Split-view groups, tab drag-and-drop, recoll/valtio state, seven settings panels — powerful, but hard to use and hard to change.
- **No shared discovery.** Every library was private; there was no way to publish a book, review it, or see what others read.
- **Operational coupling.** Vercel Postgres + Blob + a separate SSO provider meant three control planes and a bespoke OAuth integration.

The v2 goals, in product terms: **upload to the cloud, sync progress, share through a moderated public library, and let every reader review public books** — with a UI simple enough to hand to a non-technical reader.

## 2. Target architecture

```mermaid
flowchart TB
  subgraph Client["Browser"]
    SPA["React SPA (Vite)"]
    SW["Service worker (offline shell)"]
    EPUB["epub.js rendition in iframe"]
  end

  subgraph CF["Cloudflare (one Worker, one deploy)"]
    ASSETS["Static Assets\n(dist/, SPA fallback, _headers)"]
    API["Hono API\n/api/*"]
    CRON["Cron trigger\n03:17 UTC"]
  end

  D1[("D1\nusers · sessions · books · public_books\nreviews · bookmarks · reports · audit")]
  R2[("R2\nepub bodies · covers")]

  SPA -->|"fetch /api/*"| API
  SPA --> ASSETS
  EPUB -.->|"arrayBuffer"| API
  API --> D1
  API --> R2
  CRON --> R2
  CRON --> D1
```

One `wrangler deploy` ships the frontend, the API, the schema migrations and the maintenance job. There is no origin server, no container, no separate CDN configuration.

## 3. Key decisions

| Decision        | Choice                                                                                               | Why                                                                                                                                                                             | Trade-off accepted                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Runtime shape   | **Single Worker + Static Assets** instead of Next.js on `@opennextjs/cloudflare`                     | The product is a client-heavy reader; SSR adds a build pipeline, Node shims and cold-start surface for little benefit. Workers Assets gives SPA fallback + `_headers` for free. | No SSR: SEO for public pages is limited (documented roadmap).                        |
| Frontend        | **Vite + React 18 + hand-written CSS**, full rewrite                                                 | "简单风格、使用简单、功能简单" — one reading pane, one shelf, one catalog. Removes recoil/valtio/Dexie/NextAuth/React-Query stacks.                                             | Rewrite effort; some v1 features (highlights) intentionally dropped.                 |
| Database        | **D1** with explicit SQL migrations                                                                  | Native Workers binding, no connection pooling/HTTP driver, cheap at this scale.                                                                                                 | 10 GB/database limits; write throughput lower than Postgres. Fine for a reading app. |
| Files           | **R2**, keys namespaced by user; public files shared by reference                                    | Zero egress fees, S3-compatible, worker-native streaming with Range support.                                                                                                    | No built-in image resizing; covers are served as stored.                             |
| Auth            | **First-party email/password** (PBKDF2-SHA256 100k, hashed session tokens) instead of SilkPortal SSO | Removes a third-party auth dependency and the OAuth edge/node split; sessions are revocable in one table.                                                                       | No social login or SSO; email verification/reset not yet implemented.                |
| Uploads         | **Raw-body streaming to R2 staging**, then create the book                                           | Keeps 50 MB EPUBs out of JSON, gives browser progress via XHR, and lets the Worker validate zip magic after the write.                                                          | Two round-trips and nightly cleanup of abandoned staging objects.                    |
| Public library  | Separate `public_books` table + copy-on-submit, moderation queue                                     | Public content needs its own lifecycle (pending/approved/rejected/removed), rating aggregates and audit.                                                                        | One extra copy of the file while pending; rejected files are deleted.                |
| Reader progress | Debounced `PATCH /books/:id/progress` + localStorage fallback                                        | Simple last-write-wins; works offline and recovers on reconnect.                                                                                                                | No conflict resolution if two devices read simultaneously.                           |

## 4. Data mapping

| v1 (Vercel Postgres)                                                                             | v2 (D1)                                                                        | Notes                                                       |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `users` (SSO `sub` as id)                                                                        | `users` (`email_normalized` unique)                                            | New ids are UUIDs; password hash replaces SSO identity.     |
| JWT sessions                                                                                     | `sessions` rows (token SHA-256)                                                | Revocable server-side; 30-day expiry.                       |
| `books` (`epub_blob_url`, `cover_blob_url`, `cfi`, `percentage`, `annotations`, `configuration`) | `books` (`file_key`, `cover_key`, `cfi`, `progress`, `status`)                 | Annotations dropped; typography moved to `user_settings`.   |
| `settings` JSON                                                                                  | `user_settings` JSON                                                           | Same shape plus app theme + flow.                           |
| Vercel Blob URLs                                                                                 | R2 keys                                                                        | No public URLs; files stream through authorized API routes. |
| —                                                                                                | `public_books`, `reviews`, `bookmarks`, `reports`, `audit_logs`, `rate_limits` | New capabilities.                                           |

**Existing data:** v1 accounts cannot be migrated automatically (different identity model). If you must preserve them, export Postgres rows and synthesize `users` rows with a temporary password-reset flow; files can be copied from Vercel Blob to R2 with `rclone` using the keys `users/{userId}/books/…`. The demo `scripts/seed.mjs` is a working example of creating library and public content through the API.

## 5. UX rewrite

| Screen     | v1                                                        | v2                                                                                                            |
| ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Home       | Empty IDE-like grid, tabs, drag books between split panes | Landing page (logged out) → shelf with a "continue reading" card                                              |
| Shelf      | Cover grid + hidden multi-select toolbar                  | Search, status filters, cards with progress, per-book menu (read, mark read, publish, download, delete)       |
| Reader     | Multi-tab split view, annotation pills, 7 panels          | Single reader: TOC/bookmarks drawer, settings sheet (theme/tone/size/spacing/flow), progress synced indicator |
| Public     | —                                                         | Catalog with categories, search, sort by new/popular/rating; detail page with rating distribution and reviews |
| Moderation | —                                                         | Admin console: overview, queue, catalog, users, reports, audit log                                            |
| Account    | —                                                         | Profile, password, reading defaults, storage usage, account deletion                                          |

Design language: warm paper canvas, pine accent, serif titles, hairline borders, no shadows except elevation on interaction. Three reader themes (light/sepia/dark) and a full dark app theme.

## 6. Verification performed

- **Unit tests (Vitest, 14):** PBKDF2 round-trip + legacy iteration compatibility, SHA-256, validation schemas, LIKE escaping, ZIP magic detection, row serialization.
- **E2E tests (Playwright against real workerd, 19):** signup/login/logout, route guards, admin gating, EPUB upload via UI, reader open + page turn + cloud progress + restore, bookmarks add/delete, reader settings, public add-to-shelf, review create/edit/dedupe, submission → moderation → publish, rejection, withdrawal, cross-user access control (401/404), MIME spoofing rejection, pending books hidden from catalog.
- **Manual browser pass:** desktop 1360×900, mobile 390×844, dark mode, Chinese EPUB typography, cover extraction, CSP compliance (no blocked resources besides Chromium's `unload` deprecation notice from epub.js).
- **Schema:** migrations applied on a clean local D1; seed runs idempotently.

## 7. Risks and mitigations

| Risk                                           | Mitigation                                                                                                                                                                                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers request body limit (100 MB) / CPU time | Upload cap defaults to 50 MB. Password hashing is CPU-bound: 210k PBKDF2 returned 500 in production, 100k is reliable on the current plan. `ITERATIONS` lives in `worker/lib/password.ts`; move to Workers **Paid** and raise it if stronger hashing is required. |
| Free-plan CPU limits break password hashing    | Pin deployment to Workers Paid ($5/mo) or lower iterations with a documented security trade-off.                                                                                                                                                                  |
| D1 size/throughput                             | 10 GB DB limit; rows are small (no EPUB bytes). Public rating aggregates avoid COUNT scans on list pages.                                                                                                                                                         |
| Abuse: signup spam / mass uploads              | Rate limits per IP/user, storage quota, manual moderation for public content, audit log. Add Turnstile + email verification before open registration.                                                                                                             |
| Service worker stale shell                     | Navigations are network-first; hashed assets are cache-first with a versioned cache name.                                                                                                                                                                         |
| EPUB with scripts                              | `allowScriptedContent: false`; CSP blocks inline scripts and object embeds.                                                                                                                                                                                       |
| Content takedown                               | Files are shared by reference; removing a public book leaves existing readers' books intact. Reports → admin action → audit entry.                                                                                                                                |

## 8. Go-live checklist

1. `wrangler d1 create silkflow` → put `database_id` in `wrangler.jsonc`.
2. `wrangler r2 bucket create silkflow-library`.
3. Leave `ADMIN_EMAILS` empty in production (it is a development-only bootstrap; production ignores it to prevent admin-email squatting). After the curator signs up, promote them with `wrangler d1 execute DB --remote --command "UPDATE users SET role='admin' WHERE email_normalized='…'"`.
4. `pnpm db:migrate:remote`.
5. `pnpm deploy`; open `/api/health`.
6. Sign up with the curator address → confirm the admin badge and `/admin` access.
7. Upload an EPUB on desktop, read a few pages, then open the same book on a phone → progress matches.
8. Submit a book, approve from a second browser session, add it from a third account, leave a review.
9. Attach the custom domain; confirm the session cookie has `Secure` and the CSP is present on `/`.
10. Configure GitHub secrets and enable the deploy workflow.
11. Schedule D1 exports (`wrangler d1 export`) and monitor Workers Logs for 5xx.

## 9. Rollback

The v1 implementation remains in git history (`git log -- apps/reader` before the rewrite). Rolling back means restoring that tree and redeploying to Vercel; D1/R2 data would not be reused. Because v2 stores books in the cloud, exporting a user's library (`下载 EPUB 备份`) is always possible before any rollback.
