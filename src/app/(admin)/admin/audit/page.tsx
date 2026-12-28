'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuditChangesPanel } from '@/components/audit/AuditChangesPanel';
import { AuditRowDetailOverlay } from '@/components/audit/AuditRowDetailOverlay';
import { AuditSessionsPanel } from '@/components/audit/AuditSessionsPanel';
import { FilterChip } from '@/components/filter-chip';
import { InCardTabs } from '@/components/glass/InCardTabs';
import { Input } from '@/components/ui/input';
import { auditQueryString } from '@/lib/api/audit';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import type { AuditBatchDto, AuditPage, AuditRowDto, AuthEventDto } from '@/types/audit';

type Tab = 'changes' | 'sessions';

const TABS = [
  { value: 'changes', label: 'Cambios' },
  { value: 'sessions', label: 'Sesiones' },
] as const;

const positiveId = (value: string): number | undefined => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

const NOT_A_NUMBER_MESSAGE = 'Escribe un número.';
const FIELD_CLASS = 'h-11 rounded-xl';

/** The value after typing stops, so each key does not start a search. */
const useSettled = <T,>(value: T, delayMs = 300): T => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
};

/** Id filter: anything but a positive number says so instead of being ignored. */
function IdField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const invalid = value.trim() !== '' && positiveId(value) === undefined;
  return (
    <div className="w-36">
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="numeric"
        placeholder={label}
        aria-label={label}
        aria-invalid={invalid || undefined}
        className={FIELD_CLASS}
      />
      {invalid ? (
        <p role="alert" className="mt-1 text-xs text-status-overdue">
          {NOT_A_NUMBER_MESSAGE}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Cross-tenant audit for MiCasa support: every house and user, the rows
 * written outside the app, failed logins on unknown emails, and the older
 * admin actions (AdminAuditLog).
 */
export default function AdminAuditPage() {
  const [tab, setTab] = useState<Tab>('changes');
  const [ownerType, setOwnerType] = useState<'house' | 'user'>('house');
  const [ownerIdInput, setOwnerIdInput] = useState('');
  const [userIdInput, setUserIdInput] = useState('');
  const [ipInput, setIpInput] = useState('');
  const [missingActor, setMissingActor] = useState(false);
  const [unknownOnly, setUnknownOnly] = useState(false);
  const [detailRow, setDetailRow] = useState<AuditRowDto | null>(null);

  const ownerId = useSettled(positiveId(ownerIdInput));
  const userId = useSettled(positiveId(userIdInput));
  const ip = useSettled(ipInput);

  const changeQuery = useMemo(
    () => ({
      ownerType: ownerId ? ownerType : undefined,
      ownerId,
      actorUserId: userId,
      missingActor: missingActor || undefined,
    }),
    [ownerType, ownerId, userId, missingActor],
  );

  const loadBatches = useCallback(
    (cursor?: string) =>
      clientFetchFromApi<AuditPage<AuditBatchDto>>(
        `/api/admin/audit${auditQueryString(changeQuery, { groupBy: 'batch', limit: 30, cursor })}`,
      ),
    [changeQuery],
  );
  const loadBatchRows = useCallback(
    (batchKey: string) =>
      clientFetchFromApi<AuditPage<AuditRowDto>>(
        `/api/admin/audit${auditQueryString({ ...changeQuery, batchId: batchKey }, { limit: 200 })}`,
      ),
    [changeQuery],
  );
  const loadEvents = useCallback(
    (cursor?: string) =>
      clientFetchFromApi<AuditPage<AuthEventDto>>(
        `/api/admin/audit/sessions${auditQueryString(
          { userId, ip: ip.trim() || undefined, unknownOnly: unknownOnly || undefined },
          { limit: 40, cursor },
        )}`,
      ),
    [userId, ip, unknownOnly],
  );

  return (
    <div className="space-y-5" role="region" aria-label="Auditoría">
      <div>
        <h1 className="text-title text-foreground">Auditoría</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Cambios y sesiones de todas las casas y cuentas, incluidos los hechos fuera de la app.
        </p>
      </div>

      <div className="w-full max-w-[22rem]">
        <InCardTabs
          label="Vista de auditoría"
          showLabel={false}
          value={tab}
          onChange={setTab}
          options={TABS}
        />
      </div>

      <div className="flex flex-wrap items-start gap-2" role="group" aria-label="Filtros">
        {tab === 'changes' ? (
          <>
            <IdField
              label={ownerType === 'house' ? 'Id de casa' : 'Id de cuenta'}
              value={ownerIdInput}
              onChange={setOwnerIdInput}
            />
            {/* The kind only means something next to an id. */}
            {ownerIdInput.trim() !== '' ? (
              <>
                <FilterChip selected={ownerType === 'house'} onClick={() => setOwnerType('house')}>
                  Casa
                </FilterChip>
                <FilterChip selected={ownerType === 'user'} onClick={() => setOwnerType('user')}>
                  Cuenta
                </FilterChip>
              </>
            ) : null}
          </>
        ) : null}
        <IdField label="Id de usuario" value={userIdInput} onChange={setUserIdInput} />
        {tab === 'changes' ? (
          <FilterChip selected={missingActor} onClick={() => setMissingActor((v) => !v)}>
            Solo fuera de la app
          </FilterChip>
        ) : (
          <>
            <div className="w-36">
              <Input
                value={ipInput}
                onChange={(event) => setIpInput(event.target.value)}
                placeholder="IP"
                aria-label="IP"
                autoCapitalize="none"
                autoComplete="off"
                className={FIELD_CLASS}
              />
            </div>
            <FilterChip selected={unknownOnly} onClick={() => setUnknownOnly((v) => !v)}>
              Solo correos desconocidos
            </FilterChip>
          </>
        )}
      </div>

      {tab === 'changes' ? (
        <AuditChangesPanel loadBatches={loadBatches} loadBatchRows={loadBatchRows} onOpenRow={setDetailRow} />
      ) : (
        <AuditSessionsPanel
          loadEvents={loadEvents}
          showPerson
          emptyDescription="No hay eventos con estos filtros."
        />
      )}

      <AuditRowDetailOverlay
        row={detailRow}
        open={detailRow !== null}
        onOpenChange={(open) => {
          if (!open) setDetailRow(null);
        }}
      />
    </div>
  );
}
