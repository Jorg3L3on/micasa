'use client';

import { Bot, Database, LifeBuoy } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import { StatusChip } from '@/components/glass/StatusChip';
import { Skeleton } from '@/components/ui/skeleton';
import { SOURCE_LABELS } from '@/lib/audit/labels';
import type { AuditActorDto, AuditChangeDto } from '@/types/audit';

/** Who, as people read it: the name, or "Fuera de la app" / "Sistema". */
export const auditActorName = (actor: AuditActorDto): string => {
  if (actor.missingActor) return 'Fuera de la app';
  if (actor.name) return actor.name;
  return actor.source === 'SYSTEM' ? 'Sistema' : 'Alguien';
};

/** Origin chip; plain app edits by a person carry none. */
export function AuditSourceBadge({ actor, className }: { actor: AuditActorDto; className?: string }) {
  if (actor.missingActor) {
    return (
      <StatusChip tone="pending" icon={Database} className={className}>
        Fuera de la app
      </StatusChip>
    );
  }
  if (actor.source === 'AGENT') {
    return (
      <StatusChip tone="info" icon={Bot} className={className}>
        {actor.agent ? `Asistente · ${actor.agent}` : 'Asistente'}
      </StatusChip>
    );
  }
  if (actor.source === 'ADMIN') {
    return (
      <StatusChip tone="neutral" icon={LifeBuoy} className={className}>
        {SOURCE_LABELS.ADMIN}
      </StatusChip>
    );
  }
  // A nameless system write already reads "Sistema"; only label named ones.
  if (actor.source === 'SYSTEM' && actor.name) {
    return (
      <StatusChip tone="neutral" className={className}>
        {SOURCE_LABELS.SYSTEM}
      </StatusChip>
    );
  }
  return null;
}

/** Rows still to come: a round avatar and two lines, like the real ones. */
export const AuditRowsSkeleton = ({ label, rows = 5 }: { label: string; rows?: number }) => (
  <div aria-busy="true" aria-label={label} className="divide-y divide-border/40">
    {Array.from({ length: rows }).map((_, index) => (
      <div key={index} className="flex min-h-14 items-center gap-3 px-1">
        <Skeleton className="size-8 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-3 w-3/5 rounded-full" />
          <Skeleton className="h-2.5 w-1/4 rounded-full" />
        </div>
      </div>
    ))}
  </div>
);

/** Campo / Antes / Después. Stacks per field so it never scrolls sideways. */
export function AuditChangeTable({ changes }: { changes: AuditChangeDto[] }) {
  if (changes.length === 0) {
    return <p className="px-1 text-caption text-muted-foreground">Sin campos visibles en este cambio.</p>;
  }
  return (
    <GlassInset as="dl" className="divide-y divide-border/40 overflow-hidden p-0">
      {changes.map((change) => (
        <div key={change.field} className="grid gap-1 px-3 py-2 sm:grid-cols-[8rem_1fr] sm:gap-3">
          <dt className="text-caption font-medium text-muted-foreground sm:pt-0.5">{change.label}</dt>
          <dd className="min-w-0 space-y-0.5 text-sm">
            {change.before !== null ? (
              <p className="break-words text-muted-foreground line-through decoration-muted-foreground/50">
                <span className="sr-only">Antes: </span>
                {change.before}
              </p>
            ) : null}
            {change.after !== null ? (
              <p className="break-words font-medium text-foreground">
                <span className="sr-only">Después: </span>
                {change.after}
              </p>
            ) : null}
          </dd>
        </div>
      ))}
    </GlassInset>
  );
}
