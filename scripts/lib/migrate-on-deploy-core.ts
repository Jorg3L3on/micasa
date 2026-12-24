export const UNPOOLED_VAR = 'DATABASE_URL_UNPOOLED';

export type MigratePlan =
  | { action: 'skip'; reason: string }
  | { action: 'migrate'; url: string };

export class MigrateConfigError extends Error {}

/** Decide, from the environment alone, whether this build migrates and with which URL. */
export function planMigration(env: Record<string, string | undefined>): MigratePlan {
  if (env.VERCEL_ENV !== 'production') {
    return { action: 'skip', reason: 'not a Vercel production build' };
  }
  const raw = env[UNPOOLED_VAR]?.trim();
  if (!raw) {
    throw new MigrateConfigError(`${UNPOOLED_VAR} is not set; production builds need the direct (non-pooled) Postgres address.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new MigrateConfigError(`${UNPOOLED_VAR} is not a valid URL.`);
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new MigrateConfigError(`${UNPOOLED_VAR} must be a postgresql:// URL.`);
  }
  if (parsed.hostname.includes('-pooler')) {
    throw new MigrateConfigError(
      `${UNPOOLED_VAR} points at a pooled host; Prisma's migration lock needs the direct host (without "-pooler").`,
    );
  }
  return { action: 'migrate', url: raw };
}
