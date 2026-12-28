'use client';

import { useMemo, useState } from 'react';
import { Home, UserRound } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import { HOUSE_ROLE_LABEL, type HouseRoleName } from '@/components/settings/house-role';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type { AgentContextEntry } from '@/schemas/agent-context.schema';
import type { SelectableContext } from '@/types/agent-context';

type AgentContextPickerProps = {
  contexts: SelectableContext[];
  value: AgentContextEntry[];
  onChange: (value: AgentContextEntry[]) => void;
  disabled?: boolean;
  idPrefix?: string;
};

const contextKey = (entry: AgentContextEntry): string => `${entry.ownerType}:${entry.ownerId}`;

/** The server sends "Rol: owner"; people read "Dueño". */
const helperText = (context: SelectableContext): string | undefined => {
  if (context.ownerType === 'user') return 'Tus finanzas privadas';
  const role = context.helper?.match(/^Rol: (\w+)$/)?.[1];
  return HOUSE_ROLE_LABEL[role as HouseRoleName] ?? context.helper;
};

export default function AgentContextPicker({
  contexts,
  value,
  onChange,
  disabled = false,
  idPrefix = 'ctx',
}: AgentContextPickerProps) {
  const selectedKeys = useMemo(() => new Set(value.map(contextKey)), [value]);

  const handleToggle = (entry: AgentContextEntry, checked: boolean) => {
    if (disabled) return;
    onChange(
      checked ? [...value, entry] : value.filter((item) => contextKey(item) !== contextKey(entry)),
    );
  };

  if (contexts.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No hay cuentas ni casas que puedas compartir.</p>
    );
  }

  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled}>
      <legend className="px-1 text-xs font-medium text-muted-foreground">Qué puede ver</legend>
      <GlassInset as="ul" className="divide-y divide-border/40 overflow-hidden p-0">
        {contexts.map((context) => {
          const entry: AgentContextEntry = {
            ownerType: context.ownerType,
            ownerId: context.ownerId,
          };
          const key = contextKey(entry);
          const inputId = `${idPrefix}-${key}`;
          const Icon = context.ownerType === 'user' ? UserRound : Home;
          const helper = helperText(context);

          return (
            <li key={key}>
              <label
                htmlFor={inputId}
                className={cn(
                  'flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
              >
                <Icon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium break-words text-foreground">{context.label}</span>
                  {helper ? <span className="block text-xs text-muted-foreground">{helper}</span> : null}
                </span>
                <Checkbox
                  id={inputId}
                  className="size-5 rounded-md"
                  checked={selectedKeys.has(key)}
                  disabled={disabled}
                  onCheckedChange={(checked) => handleToggle(entry, checked === true)}
                />
              </label>
            </li>
          );
        })}
      </GlassInset>
      {value.length === 0 ? (
        <p className="px-1 text-xs text-status-pending" role="status">
          Elige al menos una.
        </p>
      ) : null}
    </fieldset>
  );
}

/** Hidden form fields for OAuth consent POST (application/x-www-form-urlencoded). */
export function AgentContextHiddenFields({ value }: { value: AgentContextEntry[] }) {
  return (
    <>
      {value.map((entry) => (
        <span key={contextKey(entry)} className="contents">
          <input type="hidden" name="context_owner_type" value={entry.ownerType} />
          <input type="hidden" name="context_owner_id" value={String(entry.ownerId)} />
        </span>
      ))}
    </>
  );
}

/** What a form starts with: the personal account, or the first context there is. */
export const defaultContextSelection = (contexts: SelectableContext[]): AgentContextEntry[] => {
  const first = contexts.find((ctx) => ctx.ownerType === 'user') ?? contexts[0];
  return first ? [{ ownerType: first.ownerType, ownerId: first.ownerId }] : [];
};

/** The default applies once, when the form opens: every box can then be unchecked. */
export const useDefaultContextSelection = (contexts: SelectableContext[]) =>
  useState<AgentContextEntry[]>(() => defaultContextSelection(contexts));

export const formatContextLabel = (
  entry: AgentContextEntry,
  contexts: SelectableContext[],
): string => {
  const match = contexts.find(
    (ctx) => ctx.ownerType === entry.ownerType && ctx.ownerId === entry.ownerId,
  );
  if (match) return match.label;
  return entry.ownerType === 'user' ? 'Cuenta personal' : `Casa #${entry.ownerId}`;
};
