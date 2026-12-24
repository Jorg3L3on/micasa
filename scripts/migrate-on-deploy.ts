import { spawnSync } from 'node:child_process';
import { MigrateConfigError, planMigration } from './lib/migrate-on-deploy-core';

/**
 * Runs before `next build`. On a Vercel production build it applies pending
 * Prisma migrations through the direct Neon host; any failure exits non-zero so
 * the build stops and Vercel keeps the previous deployment. Elsewhere it does nothing.
 */
function main(): number {
  let plan;
  try {
    plan = planMigration(process.env);
  } catch (error) {
    if (error instanceof MigrateConfigError) {
      console.error(`[migrate-on-deploy] ${error.message}`);
      return 1;
    }
    throw error;
  }
  if (plan.action === 'skip') {
    console.log(`[migrate-on-deploy] skipped: ${plan.reason}`);
    return 0;
  }
  console.log('[migrate-on-deploy] applying pending migrations (prisma migrate deploy)');
  const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: plan.url },
  });
  if (result.status !== 0) {
    console.error('[migrate-on-deploy] prisma migrate deploy failed; stopping the build.');
    return result.status ?? 1;
  }
  return 0;
}

process.exit(main());
