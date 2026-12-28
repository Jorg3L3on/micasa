import { describe, expect, it } from 'vitest';
import {
  connectionAccess,
  connectionStatus,
  connectionUsage,
  type Connection,
} from '@/components/settings/connection';

const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const connection: Connection = {
  kind: 'api_key',
  id: 1,
  name: 'Claude',
  keyPrefix: 'micasa_ab',
  scopes: ['read'],
  allowed_contexts: [{ ownerType: 'house', ownerId: 4 }],
  last_used_at: null,
  expires_at: null,
  revoked_at: null,
};
const houses = [{ ownerType: 'house' as const, ownerId: 4, label: 'Hogar' }];

describe('connection status', () => {
  it('shows one status, and never "Activa" without access', () => {
    expect(connectionStatus(connection, NOW)).toMatchObject({ label: 'Activa', works: true });
    expect(connectionStatus({ ...connection, allowed_contexts: [] }, NOW)).toMatchObject({
      label: 'Sin acceso',
      works: false,
    });
    expect(connectionStatus({ ...connection, expires_at: '2026-12-01T00:00:00Z' }, NOW).label).toBe('Vencida');
    expect(
      connectionStatus({ ...connection, expires_at: '2026-12-01T00:00:00Z', revoked_at: '2026-12-02T00:00:00Z' }, NOW)
        .label,
    ).toBe('Revocada');
  });
});

describe('connection copy', () => {
  it('says when it was used and when it ends', () => {
    expect(connectionUsage(connection, NOW)).toBe('Sin usar todavía');
    expect(
      connectionUsage(
        { ...connection, last_used_at: '2026-12-25T12:00:00Z', expires_at: '2027-02-28T12:00:00Z' },
        NOW,
      ),
    ).toBe('Último uso: hace 3 días · Vence en 2 meses');
  });

  it('says what it can do and where', () => {
    expect(connectionAccess(connection, houses)).toBe('Solo consulta · Hogar');
    expect(connectionAccess({ ...connection, scopes: ['read', 'write'] }, houses)).toBe('Consulta y registra · Hogar');
    expect(connectionAccess({ ...connection, allowed_contexts: [] }, houses)).toBe(
      'No puede ver ninguna cuenta ni casa',
    );
  });
});
