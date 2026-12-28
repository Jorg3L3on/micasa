'use client';

import { ChevronDown, History } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import EmptyState from '@/components/EmptyState';
import { ErrorBanner } from '@/components/error-banner';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { auditDay, formatAuditDayHeading, formatAuditTime } from '@/lib/audit/format';
import { cn } from '@/lib/utils';
import type { AuditBatchDto, AuditPage, AuditRowDto } from '@/types/audit';
import { AuditRowsSkeleton, AuditSourceBadge, auditActorName } from './audit-parts';

type BatchState = { rows: AuditRowDto[]; loading: boolean; error: string | null };

/**
 * Actividad → Cambios: one line per batch (request, import, tool call) grouped
 * by day. Expanding a batch lists its rows; a row opens the diff.
 */
export function AuditChangesPanel({
  loadBatches,
  loadBatchRows: fetchBatchRows,
  onOpenRow,
  onClearFilters,
}: {
  /** One page of batch summaries (memoize: a new function reloads the list). */
  loadBatches: (cursor?: string) => Promise<AuditPage<AuditBatchDto>>;
  /** The rows of one batch. */
  loadBatchRows: (batchKey: string) => Promise<AuditPage<AuditRowDto>>;
  onOpenRow: (row: AuditRowDto) => void;
  /** Set while a filter is on: the empty state then offers to clear it. */
  onClearFilters?: () => void;
}) {
  const [batches, setBatches] = useState<AuditBatchDto[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // A new filter wins over an answer still on its way.
  const requestRef = useRef(0);
  const [expanded, setExpanded] = useState<Record<string, BatchState>>({});

  const load = useCallback(
    async (after?: string) => {
      const request = ++requestRef.current;
      setLoading(true);
      setFailed(false);
      try {
        const page = await loadBatches(after);
        if (request !== requestRef.current) return;
        if (!after) setExpanded({});
        setBatches((prev) => (after ? [...prev, ...page.items] : page.items));
        setCursor(page.nextCursor);
      } catch {
        if (request !== requestRef.current) return;
        // The rows of the previous filters would answer the wrong question.
        if (!after) {
          setBatches([]);
          setCursor(null);
        }
        setFailed(true);
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [loadBatches],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const loadBatchRows = useCallback(
    async (batchKey: string): Promise<AuditRowDto[]> => {
      setExpanded((prev) => ({ ...prev, [batchKey]: { rows: prev[batchKey]?.rows ?? [], loading: true, error: null } }));
      try {
        const page = await fetchBatchRows(batchKey);
        setExpanded((prev) => ({ ...prev, [batchKey]: { rows: page.items, loading: false, error: null } }));
        return page.items;
      } catch {
        setExpanded((prev) => ({
          ...prev,
          [batchKey]: { rows: [], loading: false, error: 'No se pudieron cargar los cambios. Toca la fila para reintentar.' },
        }));
        return [];
      }
    },
    [fetchBatchRows],
  );

  const toggleBatch = async (batch: AuditBatchDto) => {
    if (batch.counts.total === 1) {
      const rows = expanded[batch.batchKey]?.rows.length
        ? expanded[batch.batchKey]!.rows
        : await loadBatchRows(batch.batchKey);
      if (rows[0]) onOpenRow(rows[0]);
      return;
    }
    if (expanded[batch.batchKey] && !expanded[batch.batchKey]!.loading) {
      setExpanded((prev) => {
        const next = { ...prev };
        delete next[batch.batchKey];
        return next;
      });
      return;
    }
    await loadBatchRows(batch.batchKey);
  };

  const days = useMemo(() => {
    const groups: { day: string; heading: string; items: AuditBatchDto[] }[] = [];
    for (const batch of batches) {
      const day = auditDay(batch.occurredAt);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.items.push(batch);
      else groups.push({ day, heading: formatAuditDayHeading(batch.occurredAt), items: [batch] });
    }
    return groups;
  }, [batches]);

  return (
    <div className="space-y-3">
      <GlassCard as="div">
        {batches.length === 0 && failed ? (
          <PageState
            inCard
            kind="error"
            title="No se pudo cargar la actividad"
            description="Revisa tu conexión e inténtalo de nuevo."
            onRetry={() => void load()}
          />
        ) : batches.length === 0 && loading ? (
          <AuditRowsSkeleton label="Cargando actividad" rows={6} />
        ) : batches.length === 0 ? (
          <EmptyState
            icon={History}
            message={onClearFilters ? 'Nada con estos filtros' : 'Sin actividad para mostrar'}
            description={
              onClearFilters
                ? 'Prueba con otro periodo o quita los filtros.'
                : 'Aquí aparece cada cambio que se registre desde ahora.'
            }
            action={
              onClearFilters ? { label: 'Limpiar filtros', onClick: onClearFilters, variant: 'outline' } : undefined
            }
          />
        ) : (
          <div
            className={cn('space-y-4 transition-opacity', loading && 'opacity-50')}
            aria-busy={loading}
          >
            {days.map((group) => (
              <section key={group.day} aria-label={group.heading} className="space-y-1">
                <h3 className="eyebrow px-1 text-muted-foreground">{group.heading}</h3>
                <ul role="list" className="divide-y divide-border/40">
                  {group.items.map((batch) => {
                    const state = expanded[batch.batchKey];
                    const isOpen = batch.counts.total > 1 && !!state;
                    return (
                      <li key={batch.batchKey}>
                        <button
                          type="button"
                          onClick={() => void toggleBatch(batch)}
                          aria-expanded={batch.counts.total > 1 ? isOpen : undefined}
                          className="flex w-full min-h-11 items-start gap-3 rounded-lg px-1 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            aria-hidden
                            className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
                          >
                            {auditActorName(batch.actor).slice(0, 1).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="block text-sm">
                              <span className="font-semibold">{auditActorName(batch.actor)}</span>{' '}
                              <span className="text-foreground/90">{batch.summary}</span>
                            </span>
                            <span className="flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground">
                              <span>{formatAuditTime(batch.occurredAt)}</span>
                              <AuditSourceBadge actor={batch.actor} />
                            </span>
                          </span>
                          {batch.counts.total > 1 ? (
                            <ChevronDown
                              aria-hidden
                              className={cn(
                                'mt-1.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-(--motion-base)',
                                isOpen && 'rotate-180',
                              )}
                            />
                          ) : null}
                        </button>
                        {isOpen ? (
                          <div className="mb-2 ml-11 space-y-1">
                            {state.error ? <ErrorBanner>{state.error}</ErrorBanner> : null}
                            {state.loading ? (
                              <Skeleton className="h-10 w-full rounded-lg" />
                            ) : (
                              <ul role="list" className="border-l border-border/60 pl-3">
                                {state.rows.map((row) => (
                                  <li key={row.id}>
                                    <button
                                      type="button"
                                      onClick={() => onOpenRow(row)}
                                      className="flex w-full min-h-11 items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                      <span className="line-clamp-2 min-w-0 break-words" title={row.summary}>
                                        {row.summary}
                                      </span>
                                      <span className="shrink-0 text-caption text-muted-foreground">
                                        {row.changes.length} {row.changes.length === 1 ? 'campo' : 'campos'}
                                      </span>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </GlassCard>
      {failed && batches.length > 0 ? (
        <ErrorBanner>No se pudo cargar la actividad anterior. Inténtalo de nuevo.</ErrorBanner>
      ) : null}
      {cursor ? (
        <div className="flex justify-center">
          <Button type="button" variant="ghost" className="h-11 md:h-9" disabled={loading} onClick={() => void load(cursor)}>
            {loading ? 'Cargando…' : 'Ver actividad anterior'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
