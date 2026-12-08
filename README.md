<h1 align="center">SilkReader</h1>
<h2 align="center">A quiet, cloud-native EPUB reading room</h2>

<p align="center">
  Upload EPUBs to the cloud · sync reading progress across devices · discover, review and share books through a moderated public library.
</p>

<p align="center">
  Runs entirely on Cloudflare Workers + D1 + R2. One deploy ships the app, the API and the database migrations.
</p>

---

## What's inside

- **Reader** — one clean reading pane with table of contents, bookmarks, three themes, adjustable type and flow; progress saved to the cloud on every page turn.
- **Shelf** — search, filter by reading state, continue-reading card, per-book actions (publish, download backup, delete), storage usage.
- **Public library** — submissions go through an admin review queue; approved books can be added to any shelf in one click, with ratings, reviews, reports and takedowns.
- **Admin console** — overview metrics, moderation, catalog management, user roles/bans, report resolution, audit log.
- **Accounts** — email/password auth, password change, account deletion, 30-day revocable sessions, rate limits and quotas.

## Repository layout

| Path                                     | Stack                                                    | Role                                                              |
| ---------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| `apps/reader`                            | Vite + React 18 SPA, Hono on Cloudflare Workers, D1 + R2 | **The product** — see [its README](apps/reader/README.md)         |
| `apps/website`                           | Next.js 12                                               | Marketing site (unchanged, not part of the Cloudflare deployment) |
| `packages/epubjs`                        | vendored epub.js                                         | Reader engine, consumed as source                                 |
| `packages/internal`, `packages/tailwind` | TS utils, Tailwind preset                                | Shared by the marketing site                                      |
| `docs/cloudflare-migration.md`           | —                                                        | Architecture decisions, data mapping, go-live and rollback        |

## Development

```bash
pnpm install

cd apps/reader
cp .dev.vars.example .dev.vars
pnpm db:migrate
pnpm db:seed
pnpm dev            # API on :8787, app on :7127
```

Seeded local accounts: `admin@silkflow.local`, `momo@silkflow.local`, `lin@silkflow.local` — password `silkflow123` (local only).

Run `pnpm --filter @silkflow/reader typecheck`, `pnpm --filter @silkflow/reader test`, or `pnpm --filter @silkflow/reader test:e2e` for the full verification stack. The marketing site still runs with `pnpm --filter @silkflow/website dev`.

## Deployment

```bash
cd apps/reader
npx wrangler login
npx wrangler d1 create silkflow        # put database_id into wrangler.jsonc
npx wrangler r2 bucket create silkflow-library
pnpm db:migrate:remote
pnpm deploy
```

Set `ADMIN_EMAILS` (comma-separated) in `wrangler.jsonc` before the first deploy, then attach a custom domain in the Cloudflare dashboard. GitHub Actions does the same on `main`; see [apps/reader/README.md#deploying-to-cloudflare](apps/reader/README.md#deploying-to-cloudflare).

## License

BSD-2-Clause — see [LICENSE](LICENSE).
