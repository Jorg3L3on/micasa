# Deployment (Vercel)

**`main` is production.** Merging to `main` deploys production. Work reaches it through **`sandbox`**.

| Step | Pull request | Deploy |
| ---- | ------------ | ------ |
| Work | work branch → `sandbox` | None |
| Publish (Jorge only) | `sandbox` → `main` | Production |

- Start every work branch from `sandbox` and open its pull request into `sandbox`, never into `main`.
- Several pieces of work can wait together in `sandbox`. Jorge publishes them all with one pull request from `sandbox` to `main`.
- A large feature may still collect its slices in a `feat/<feature-slug>` branch. That branch also goes into `sandbox`.

## Checks

`.github/workflows/ci.yml` runs on every pull request, whatever its base, and on pushes to `main`. It does **not** run on pushes to `sandbox`: after a merge there, the result of several branches together is first checked by the `sandbox` → `main` pull request. Run the checks locally on `sandbox` when merged branches touch the same area.

## Before publishing

- The checks on the `sandbox` → `main` pull request pass.
- The production deploy applies pending database changes by itself (see **Migrations on deploy**); do not run them by hand. If there are any, take a Neon backup first.

## Vercel

Keep **Production Branch = `main`**. `vercel.json` turns off deploys for every other branch, so work branches and `sandbox` have no preview: look at them locally.

Unexpected API failures log a JSON line (`event: api.unexpected_error`) with `route`, `owner_type`, and `owner_id`. User id only — no email in the line. Vercel runtime logs are the place to read them.

## Database host (Neon)

Production runs on Vercel with `@prisma/adapter-neon` (`src/lib/prisma.ts`), which opens a pool per serverless instance. `DATABASE_URL` should use Neon's **pooled** host (`<endpoint>-pooler.<region>.aws.neon.tech`) so many short-lived instances share PgBouncer connections instead of each opening its own.

Migrations read the same `DATABASE_URL` (`prisma.config.ts`). PgBouncer in transaction mode does not keep the session advisory lock `prisma migrate deploy` takes, so run migrations with the **direct** host (same URL without `-pooler`), e.g. `DATABASE_URL=<direct url> npx prisma migrate deploy`.

## Migrations on deploy

`npm run build` runs `scripts/migrate-on-deploy.ts` before `next build`. Only when `VERCEL_ENV=production` it runs `prisma migrate deploy` against `DATABASE_URL_UNPOOLED`. Local and CI builds, and any other Vercel build, skip it (the script prints "skipped" and exits 0).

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
