# Repository Guidelines

## Project Structure & Module Organization

- Monorepo managed by pnpm and Turborepo (`pnpm-workspace.yaml` ties apps and packages together).
- Apps:
  - `apps/reader` — **the product**: React 18 + Vite SPA, Hono API on Cloudflare Workers, D1 (SQLite) + R2. Dev: Worker on `:8787`, Vite on `:7127`. Deployed with Wrangler; see `apps/reader/README.md`.
  - `apps/website` — marketing Next.js site on `:7117` (not part of the Cloudflare deployment).
- Packages: `packages/internal` (shared React/TS utilities), `packages/tailwind` (Tailwind preset), `packages/epubjs` (vendored reader engine).
- `apps/reader/shared/` holds types + constants shared by the SPA and the Worker; keep it dependency-free.
- Cloudflare config lives in `apps/reader/wrangler.jsonc`; D1 schema in `apps/reader/migrations/`.
- Local secrets/vars go in `apps/reader/.dev.vars` (copy `.dev.vars.example`); never commit it.
- Architecture and migration decisions: `docs/cloudflare-migration.md`.

## Build, Test, and Development Commands

- `pnpm install` — bootstrap dependencies; rerun after workspace changes.
- `pnpm --filter @silkflow/reader dev` — API + SPA with hot reload (needs `.dev.vars`, `pnpm db:migrate`, optionally `pnpm db:seed`).
- `pnpm --filter @silkflow/reader build` — production SPA build into `apps/reader/dist`.
- `pnpm --filter @silkflow/reader typecheck` — TypeScript for SPA + Worker.
- `pnpm --filter @silkflow/reader test` — Vitest unit tests.
- `pnpm --filter @silkflow/reader test:e2e` — Playwright against real workerd (build + migrate + seed first).
- `pnpm --filter @silkflow/reader deploy` — build and `wrangler deploy`.
- `pnpm --filter @silkflow/epubjs test` — Karma/Mocha suite (headless Chrome required).

## Coding Style & Naming Conventions

- TypeScript-first; prefer `.ts`/`.tsx`. Client code imports `@/` (src) and `@shared/` aliases; Worker code imports relative paths plus `@shared/`.
- Prettier enforces 2-space indentation, single quotes, trailing commas, and no semicolons (`prettier.config.js`).
- Components PascalCase, hooks `use*`, API routes grouped by resource under `worker/routes/`.
- SQL is always parameterised; dynamic ordering must come from a whitelist.
- User-facing copy is Chinese; keep it plain and calm. Error messages come from the API (`{ error, message }`).

## Testing Guidelines

- Worker logic that is pure (validation, hashing, serialization, storage keys) gets a Vitest test in `apps/reader/tests/unit/`.
- User flows get a Playwright test in `apps/reader/tests/e2e/`; tests create their own users and unique EPUBs (see `helpers.ts`) so they can run repeatedly.
- For schema/API changes, run migrations against local D1 and exercise the affected endpoint end-to-end before opening a PR.
- Note manual smoke steps and screenshots for visual changes; `scripts/recon.mjs` captures every screen at desktop and mobile sizes.

## Commit & Pull Request Guidelines

- Use Conventional Commits (`feat(reader):`, `fix(reader):`, `docs:`) mirroring the existing history/scopes.
- PRs should link issues, summarise UX changes, and attach screenshots or recordings for reader/website tweaks.
- Before opening a PR run `pnpm --filter @silkflow/reader typecheck`, `test`, `build`, and `test:e2e` (when the change touches the API or reader); call out known gaps or platform caveats.
