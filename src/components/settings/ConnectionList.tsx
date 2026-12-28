'use client';

import { useState } from 'react';
import { ChevronDown, Layers, MoreHorizontal, Pencil, ShieldOff } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import { StatusChip } from '@/components/glass/StatusChip';
import {
  connectionAccess,
  connectionStatus,
  connectionUsage,
  type Connection,
} from '@/components/settings/connection';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { SelectableContext } from '@/types/agent-context';

export type ConnectionAction = 'contexts' | 'rename' | 'revoke';

type ConnectionListProps = {
  connections: Connection[];
  selectableContexts: SelectableContext[];
  onAction: (action: ConnectionAction, connection: Connection) => void;
};

const ConnectionRow = ({
  connection,
  selectableContexts,
  onAction,
}: Omit<ConnectionListProps, 'connections'> & { connection: Connection }) => {
  const status = connectionStatus(connection);
  const revoked = connection.revoked_at != null;

  return (
    <li className="flex items-start gap-2 py-2.5 pr-1.5 pl-3">
      <div className={cn('min-w-0 flex-1 space-y-0.5 py-0.5', !status.works && 'opacity-70')}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 text-sm font-medium break-words text-foreground">{connection.name}</p>
          <StatusChip tone={status.tone}>{status.label}</StatusChip>
        </div>
        <p className="text-xs break-words text-muted-foreground">
          {connectionAccess(connection, selectableContexts)}
        </p>
        {/* Relative to now: the server and the browser may be a minute apart. */}
        <p className="text-xs text-muted-foreground" suppressHydrationWarning>
          {status.label === 'Vencida' || revoked ? 'Ya no funciona' : connectionUsage(connection)}
        </p>
        {connection.keyPrefix ? (
          <p className="truncate font-mono text-caption text-muted-foreground">{connection.keyPrefix}…</p>
        ) : null}
      </div>
      {revoked ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0"
              aria-label={`Más acciones para ${connection.name}`}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onAction('contexts', connection)}>
              <Layers className="size-4" aria-hidden /> Cambiar qué puede ver
            </DropdownMenuItem>
            {connection.kind === 'api_key' ? (
              <DropdownMenuItem onSelect={() => onAction('rename', connection)}>
                <Pencil className="size-4" aria-hidden /> Cambiar nombre
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('revoke', connection)}>
              <ShieldOff className="size-4" aria-hidden /> Revocar
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
};

const LIST_CLASS = 'divide-y divide-border/40 overflow-hidden p-0';

/** Connections that still count, then the revoked ones behind a closed row. */
export function ConnectionList({ connections, selectableContexts, onAction }: ConnectionListProps) {
  const [showRevoked, setShowRevoked] = useState(false);
  const current = connections.filter((connection) => connection.revoked_at == null);
  const revoked = connections.filter((connection) => connection.revoked_at != null);

  const rows = (items: Connection[]) =>
    items.map((connection) => (
      <ConnectionRow
        key={connection.id}
        connection={connection}
        selectableContexts={selectableContexts}
        onAction={onAction}
      />
    ));

  return (
    <div className="space-y-2">
      {current.length > 0 ? (
        <GlassInset as="ul" className={LIST_CLASS}>
          {rows(current)}
        </GlassInset>
      ) : null}
      {revoked.length > 0 ? (
        <>
          <Button
            type="button"
            variant="ghost"
            className="h-11 px-2 text-muted-foreground"
            aria-expanded={showRevoked}
            onClick={() => setShowRevoked((open) => !open)}
          >
            Revocadas ({revoked.length})
            <ChevronDown className={cn('size-4 transition-transform', showRevoked && 'rotate-180')} aria-hidden />
          </Button>
          {showRevoked ? (
            <GlassInset as="ul" className={LIST_CLASS}>
              {rows(revoked)}
            </GlassInset>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
