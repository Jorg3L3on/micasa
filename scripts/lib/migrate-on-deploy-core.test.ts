import { describe, expect, it } from 'vitest';
import { MigrateConfigError, planMigration } from './migrate-on-deploy-core';

const prod = { VERCEL_ENV: 'production' };

describe('planMigration', () => {
  it('skips outside Vercel production', () => {
    for (const env of [{}, { VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'development' }, { CI: 'true' }]) {
      expect(planMigration(env).action).toBe('skip');
    }
  });
  it('migrates with the unpooled url in production', () => {
    const url = 'postgresql://@ep-x.us-east-2.aws.neon.tech/db';
    expect(planMigration({ ...prod, DATABASE_URL_UNPOOLED: url })).toEqual({ action: 'migrate', url });
  });
  it('fails when missing, pooled or not postgres, without leaking the value', () => {
    const bad = [
      undefined,
      '',
      'postgresql://ep-x-pooler.us-east-2.aws.neon.tech/db',
      'mysql://host/db',
      'not a url ep-x-secret-marker',
    ];
    for (const value of bad) {
      let message = '';
      try {
        planMigration({ ...prod, DATABASE_URL_UNPOOLED: value });
      } catch (e) {
        expect(e).toBeInstanceOf(MigrateConfigError);
        message = (e as Error).message;
      }
      expect(message).toContain('DATABASE_URL_UNPOOLED');
      expect(message).not.toContain('ep-x-secret-marker');
    }
  });
  it('does not fall back to DATABASE_URL', () => {
    expect(() => planMigration({ ...prod, DATABASE_URL: 'postgresql://@h/db' })).toThrow(MigrateConfigError);
  });
});
