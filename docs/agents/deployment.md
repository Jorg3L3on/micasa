# Deployment (Vercel)

**`main` is production.** Merging to `main` deploys production.

Slice work from **`ship-feature`** uses **`feat/<feature-slug>`** so incomplete PRDs do not hit prod.

| Step | Branch | Deploy |
| ---- | ------ | ------ |
| Slice PRs | `feat/<slug>` | Preview |
| Release | PR `feat/<slug>` → `main` | Production (once) |

Agents open slice PRs into `feat/<slug>`, **merge those slice PRs** once CI is green, and open the final PR to `main`. **You merge only** the final PR to `main` (production).

## Per PRD

~1 preview per slice merge on `feat/<slug>`; **1** prod deploy when you merge the feature PR to `main`.

## Before prod merge

- Run `npm run ci` on the feature branch when possible
- Migrations apply themselves on the production build (see **Migrations on deploy**); do not run them by hand.

## Vercel

Keep **Production Branch = `main`**.

Unexpected API failures log a JSON line (`event: api.unexpected_error`) with `route`, `owner_type`, and `owner_id`. User id only — no email in the line. Vercel runtime logs are the place to read them.

## Database host (Neon)

Production runs on Vercel with `@prisma/adapter-neon` (`src/lib/prisma.ts`), which opens a pool per serverless instance. `DATABASE_URL` should use Neon's **pooled** host (`<endpoint>-pooler.<region>.aws.neon.tech`) so many short-lived instances share PgBouncer connections instead of each opening its own.

Migrations read the same `DATABASE_URL` (`prisma.config.ts`). PgBouncer in transaction mode does not keep the session advisory lock `prisma migrate deploy` takes, so run migrations with the **direct** host (same URL without `-pooler`), e.g. `DATABASE_URL=<direct url> npx prisma migrate deploy`.

## Migrations on deploy

`npm run build` type-checks first (`next typegen`, then `npm run typecheck`), then runs `scripts/migrate-on-deploy.ts` before `next build`, so a type error stops the deploy before any migration is applied. The script sets `MICASA_TYPES_CHECKED=1` so `next build` does not check the types a second time; never set that variable in Vercel. Only when `VERCEL_ENV=production` it runs `prisma migrate deploy` against `DATABASE_URL_UNPOOLED`. Local, CI and preview builds skip it (the script prints "skipped" and exits 0).

- **Build command:** `vercel.json` sets `buildCommand` to `npm run build`, which overrides the Build Command in Vercel's project settings. Keep it. Any other command, such as `prisma generate && next build`, skips the migrations and the build still succeeds, so production runs new code on the old database (this broke the Panel on 2026-12-24).
- **Variable:** set `DATABASE_URL_UNPOOLED` in Vercel (Production) to Neon's **direct** host, the same URL as `DATABASE_URL` without `-pooler`. There is no fallback to `DATABASE_URL`: Prisma's advisory lock needs a direct connection. If the variable is missing, is not a `postgresql://` URL, or points at a `-pooler` host, the build fails with a message naming the variable (never its value).
- **Idempotent:** a second run with nothing pending changes nothing.
- **Before a release with migrations:** take a Neon backup (branch or snapshot).
- **After a release with migrations:** a successful build does not prove they ran. Check that the Vercel build log shows `Running "npm run build"` and then `[migrate-on-deploy] applying pending migrations`, and open the Panel signed in.
- **Failure:** a failing migration exits non-zero, `next build` never starts and Vercel keeps serving the previous deployment.
- **Recovering:** read the failure in the Vercel build log. Prisma marks the migration as failed and blocks every later deploy (P3009) until it is resolved. A migration that stops halfway can leave the statements before the error applied, so with the direct URL:
  1. Compare the database with the migration file and undo what it left behind (for example a table created before the error). Back up first.
  2. Mark it with `npx prisma migrate resolve --rolled-back <name>`. If you finished its remaining statements by hand instead, use `--applied <name>`.
  3. Fix the migration file if it was wrong (only one that never finished in production; never edit an applied one) and redeploy.

## Server timings

`measure()` (`src/features/monthly/server/monthly.performance.ts`) prints `[perf] <step> <ms>` lines only when `MICASA_PERF_LOG=1`. Leave it unset on Vercel; set it locally when measuring the Panel.
