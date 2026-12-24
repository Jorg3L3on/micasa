# Contributing to Micasa

## Getting started

```bash
npm install
cp .env.example .env   # see README.md for full setup + seed
npx prisma generate
npx prisma migrate dev
npm run dev
```

Architecture: [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md). UI: [DESIGN.md](DESIGN.md).

## Workflow with AI

Details: [docs/agents/workflow.md](docs/agents/workflow.md).

1. **Plan** — `/prd` → `tasks/prd-*.md` or `/to-prd` → parent GitHub issue
2. **Ship** — `/ship-feature tasks/prd-….md` (parent issue + slice issues + `feat/<slug>` branch)
3. **Agent merges** each slice PR into `feat/<slug>` after CI is green (preview on Vercel)
4. **You merge** the final PR `feat/<slug>` → `main` once (production)

**One-time:** `bash scripts/create-github-labels.sh` after `gh auth login`.

**Shared Cursor skills** (optional, install once per machine): see [docs/agents/workflow.md](docs/agents/workflow.md) for the install script path on your machine.

Agents may merge slice PRs into `feat/<slug>`. Agents must **not** merge to `main` or push to production.

## Before you open a PR

Run each check once, on what you changed. GitHub runs the full pipeline on every PR, on its own machines.

```bash
npm run lint
npx vitest related --run <changed files>   # only the tests that import them
npm run build                              # when you touch pages, config or dependencies
```

- `npm run build` already type-checks. Without a build, use `npm run typecheck`; do not run both.
- `npm run ci` already includes the tests and the build. Run it instead of the commands above, not after them, and keep it for releases or changes that cross many domains.
- To read a failure again, save the output (`npm test > /tmp/test.log 2>&1`) instead of running the suite again.

`tsc` is TypeScript 7 (the native compiler, installed as `native-typescript`). `typescript` stays on 5.x for the tools that import its API: ESLint, Prisma, Next.js and `validate:audit-coverage`. Keep the alias name sorted before `typescript`, because npm links the first of the two as `node_modules/.bin/tsc`.

- Branch: `feat/<issue>-slug` for slices, or `feat/<feature-slug>` integration branch per [docs/agents/deployment.md](docs/agents/deployment.md)
- PR body: `Closes #<issue>`, `Part of #<parent>` when applicable
- **UI PRs:** match [DESIGN.md](DESIGN.md). Capture README screenshots from this app; do not commit third-party mockups.

## Security

Do not commit `.env` or secrets.
