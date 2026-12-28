'use client';

import {
  Bot,
  KeyRound,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import EmptyState from '@/components/EmptyState';
import { ErrorBanner } from '@/components/error-banner';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { Button } from '@/components/ui/button';
import { formatAuditRelative } from '@/lib/audit/format';
import { STATUS_SOFT_CLASS, STATUS_TEXT_CLASS } from '@/lib/status-tone';
import { cn } from '@/lib/utils';
import type { AuditPage, AuthEventDto } from '@/types/audit';
import { AuditRowsSkeleton } from './audit-parts';

const KIND_COPY: Record<string, { label: string; icon: LucideIcon; tone?: 'overdue' | 'success' | 'info' }> = {
  LOGIN: { label: 'Inició sesión', icon: LogIn, tone: 'success' },
  LOGOUT: { label: 'Cerró sesión', icon: LogOut },
  LOGIN_FAILED: { label: 'Intento de inicio de sesión fallido', icon: ShieldAlert, tone: 'overdue' },
  REGISTER: { label: 'Creó su cuenta', icon: UserPlus, tone: 'success' },
  PASSWORD_CHANGED: { label: 'Cambió su contraseña', icon: KeyRound },
  PASSWORD_OVERRIDDEN: { label: 'Soporte asignó una contraseña temporal', icon: ShieldCheck, tone: 'info' },
  API_KEY_CREATED: { label: 'Creó una llave de conexión', icon: Bot, tone: 'info' },
  API_KEY_REVOKED: { label: 'Revocó una llave de conexión', icon: Bot },
  OAUTH_GRANT_ISSUED: { label: 'Conectó una app', icon: Bot, tone: 'info' },
  OAUTH_GRANT_REVOKED: { label: 'Desconectó una app', icon: Bot },
  AGENT_AUTH_FAILED: { label: 'Una conexión fue rechazada', icon: ShieldAlert, tone: 'overdue' },
};

const REASON_COPY: Record<string, string> = {
  wrong_password: 'contraseña incorrecta',
  inactive: 'cuenta desactivada',
  unknown_email: 'correo no registrado',
};

const eventDetail = (event: AuthEventDto): string | null => {
  if (event.kind === 'LOGIN_FAILED' && event.reason) return REASON_COPY[event.reason] ?? event.reason;
  if (event.kind === 'AGENT_AUTH_FAILED' && event.reason) return event.reason;
  const name = event.metadata?.name;
  if (typeof name === 'string') return name;
  return null;
};

/**
 * Actividad → Sesiones. Account: the caller's own events, tokens included.
 * House: every member's logins, logouts and failed attempts.
 */
export function AuditSessionsPanel({
  loadEvents,
  showPerson,
  emptyDescription,
  onShowSessionChanges,
  onClearFilters,
}: {
  /** One page of events (memoize: a new function reloads the list). */
  loadEvents: (cursor?: string) => Promise<AuditPage<AuthEventDto>>;
  /** Name each event's person (house context, admin). */
  showPerson: boolean;
  emptyDescription: string;
  onShowSessionChanges?: (event: AuthEventDto) => void;
  /** Set while a filter is on: the empty state then offers to clear it. */
  onClearFilters?: () => void;
}) {
  const [events, setEvents] = useState<AuthEventDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // A new filter wins over an answer still on its way.
  const requestRef = useRef(0);

  const load = useCallback(
    async (after?: string) => {
      const request = ++requestRef.current;
      setLoading(true);
      setFailed(false);
      try {
        const page = await loadEvents(after);
        if (request !== requestRef.current) return;
        setEvents((prev) => (after ? [...prev, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch {
        if (request !== requestRef.current) return;
        // The rows of the previous filters would answer the wrong question.
        if (!after) {
          setEvents([]);
          setCursor(null);
        }
        setFailed(true);
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [loadEvents],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      <GlassCard as="div">
        {events.length === 0 && failed ? (
          <PageState
            inCard
            kind="error"
            title="No se pudieron cargar las sesiones"
            description="Revisa tu conexión e inténtalo de nuevo."
            onRetry={() => void load()}
          />
        ) : events.length === 0 && loading ? (
          <AuditRowsSkeleton label="Cargando sesiones" />
        ) : events.length === 0 ? (
          <EmptyState
            icon={LogIn}
            message={onClearFilters ? 'Nada con estos filtros' : 'Sin sesiones registradas'}
            description={onClearFilters ? 'Prueba con otra persona o quita los filtros.' : emptyDescription}
            action={
              onClearFilters ? { label: 'Limpiar filtros', onClick: onClearFilters, variant: 'outline' } : undefined
            }
          />
        ) : (
          <ul
            role="list"
            aria-busy={loading}
            className={cn('divide-y divide-border/40 transition-opacity', loading && 'opacity-50')}
          >
            {events.map((event) => {
              const copy = KIND_COPY[event.kind] ?? { label: event.kind, icon: LogIn };
              const Icon = copy.icon;
              const detail = eventDetail(event);
              const device = [event.device, event.ip].filter(Boolean).join(' · ');
              return (
                <li key={event.id} className="flex items-start gap-3 px-1 py-2.5">
                  <span
                    aria-hidden
                    className={cn(
                      'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full',
                      copy.tone ? STATUS_SOFT_CLASS[copy.tone] : 'bg-muted',
                    )}
                  >
                    <Icon className={cn('h-4 w-4', copy.tone ? STATUS_TEXT_CLASS[copy.tone] : 'text-muted-foreground')} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm">
                      {showPerson ? (
                        <span className="font-semibold">
                          {event.userName ?? (event.metadata?.unknown_email ? 'Correo desconocido' : 'Sin usuario')} ·{' '}
                        </span>
                      ) : null}
                      {copy.label}
                      {detail ? <span className="text-muted-foreground"> · {detail}</span> : null}
                    </p>
                    <p className="text-caption text-muted-foreground">
                      {formatAuditRelative(event.occurredAt)}
                      {device ? ` · ${device}` : ''}
                    </p>
                    {event.kind === 'LOGIN' && event.changeCount && onShowSessionChanges ? (
                      <Button
                        type="button"
                        variant="link"
                        className="-ml-2 h-11 px-2 text-caption md:h-8"
                        onClick={() => onShowSessionChanges(event)}
                      >
                        {event.changeCount} {event.changeCount === 1 ? 'cambio' : 'cambios'} en esta sesión
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </GlassCard>
      {failed && events.length > 0 ? (
        <ErrorBanner>No se pudieron cargar las sesiones anteriores. Inténtalo de nuevo.</ErrorBanner>
      ) : null}
      {cursor ? (
        <div className="flex justify-center">
          <Button type="button" variant="ghost" className="h-11 md:h-9" disabled={loading} onClick={() => void load(cursor)}>
            {loading ? 'Cargando…' : 'Ver sesiones anteriores'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
