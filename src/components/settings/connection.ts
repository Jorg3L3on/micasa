import type { ChipTone } from '@/components/glass/StatusChip';
import { formatContextLabel } from '@/components/settings/AgentContextPicker';
import type { AgentContextEntry } from '@/schemas/agent-context.schema';
import type { SelectableContext } from '@/types/agent-context';

/** An access key or an app signed in with OAuth: both read and act the same here. */
export type Connection = {
  kind: 'api_key' | 'oauth_grant';
  id: number;
  name: string;
  /** Start of the key ("micasa_ab12"); apps have none. */
  keyPrefix: string | null;
  scopes: string[];
  allowed_contexts: AgentContextEntry[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
};

const ENDPOINT: Record<Connection['kind'], string> = {
  api_key: '/api/account/api-keys',
  oauth_grant: '/api/account/oauth-grants',
};

export const connectionEndpoint = (connection: Pick<Connection, 'kind' | 'id'>): string =>
  `${ENDPOINT[connection.kind]}/${connection.id}`;

export const isSameConnection = (a: Connection, b: Connection): boolean =>
  a.kind === b.kind && a.id === b.id;

const RELATIVE_UNITS: Array<{ unit: Intl.RelativeTimeFormatUnit; ms: number }> = [
  { unit: 'year', ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: 'month', ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: 'day', ms: 24 * 60 * 60 * 1000 },
  { unit: 'hour', ms: 60 * 60 * 1000 },
  { unit: 'minute', ms: 60 * 1000 },
];

const relativeFormatter = new Intl.RelativeTimeFormat('es-MX', { numeric: 'auto' });

const relativeTo = (iso: string, now: number): string | null => {
  const diff = new Date(iso).getTime() - now;
  const match = RELATIVE_UNITS.find(({ ms }) => Math.abs(diff) >= ms);
  return match ? relativeFormatter.format(Math.round(diff / match.ms), match.unit) : null;
};

/** "Último uso: hace 3 días · Vence en 2 meses". */
export const connectionUsage = (connection: Connection, now: number = Date.now()): string => {
  const used = connection.last_used_at
    ? `Último uso: ${relativeTo(connection.last_used_at, now) ?? 'hace un momento'}`
    : 'Sin usar todavía';
  if (!connection.expires_at) return used;
  return `${used} · Vence ${relativeTo(connection.expires_at, now) ?? 'en un momento'}`;
};

export const isConnectionExpired = (connection: Connection, now: number = Date.now()): boolean =>
  connection.expires_at != null && new Date(connection.expires_at).getTime() <= now;

/** One status per connection. */
export const connectionStatus = (
  connection: Connection,
  now: number = Date.now(),
): { label: string; tone: ChipTone; works: boolean } => {
  if (connection.revoked_at) return { label: 'Revocada', tone: 'neutral', works: false };
  if (isConnectionExpired(connection, now)) return { label: 'Vencida', tone: 'pending', works: false };
  if (connection.allowed_contexts.length === 0) {
    return { label: 'Sin acceso', tone: 'pending', works: false };
  }
  return { label: 'Activa', tone: 'success', works: true };
};

/** "Consulta y registra · Cuenta personal, Hogar". */
export const connectionAccess = (
  connection: Connection,
  selectableContexts: SelectableContext[],
): string => {
  if (connection.allowed_contexts.length === 0) return 'No puede ver ninguna cuenta ni casa';
  const verb = connection.scopes.includes('write') ? 'Consulta y registra' : 'Solo consulta';
  const where = connection.allowed_contexts
    .map((entry) => formatContextLabel(entry, selectableContexts))
    .join(', ');
  return `${verb} · ${where}`;
};
