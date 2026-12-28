'use client';

import { useCallback, useMemo, useState } from 'react';
import { KeyRound, Plug, Plus } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import EmptyState from '@/components/EmptyState';
import { GlassCard } from '@/components/glass/GlassCard';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayErrorBanner,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import AgentContextPicker from '@/components/settings/AgentContextPicker';
import { ConnectionGuides } from '@/components/settings/ConnectionGuides';
import { ConnectionList, type ConnectionAction } from '@/components/settings/ConnectionList';
import {
  CreateConnectionOverlay,
  type NewConnectionValues,
} from '@/components/settings/CreateConnectionOverlay';
import { connectionEndpoint, isSameConnection, type Connection } from '@/components/settings/connection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRegisterToolbarActions } from '@/context/toolbar-actions-context';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import type { AgentContextEntry } from '@/schemas/agent-context.schema';
import type { SelectableContext } from '@/types/agent-context';

export type ApiKeySummary = {
  id: number;
  name: string;
  key_prefix: string;
  scopes: string[];
  allowed_contexts: AgentContextEntry[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type OAuthGrantSummary = {
  id: number;
  client_id: string;
  client_name: string;
  scopes: string[];
  allowed_contexts: AgentContextEntry[];
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

const fromApiKey = ({ key_prefix, ...key }: ApiKeySummary): Connection => ({
  ...key,
  kind: 'api_key',
  keyPrefix: key_prefix,
});

const fromOAuthGrant = ({ client_name, ...grant }: OAuthGrantSummary): Connection => ({
  ...grant,
  kind: 'oauth_grant',
  name: client_name,
  keyPrefix: null,
});

type EditFormProps = {
  connection: Connection;
  busy: boolean;
  /** Saves and closes; its rejection is shown in the form. */
  onSave: (patch: { name: string } | { allowed_contexts: AgentContextEntry[] }) => Promise<void>;
};

const RenameForm = ({ connection, busy, onSave }: EditFormProps) => {
  const [name, setName] = useState(connection.name);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await onSave({ name: name.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el nombre');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" aria-busy={busy}>
      {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <GroupedRow label="Nombre" htmlFor="connection-rename">
          <Input
            id="connection-rename"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            disabled={busy}
            autoComplete="off"
            autoFocus
            className={OVERLAY_ROW_INPUT_CLASS}
          />
        </GroupedRow>
      </div>
      <Button
        type="submit"
        disabled={busy || !name.trim() || name.trim() === connection.name}
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
      >
        {busy ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  );
};

const ContextsForm = ({
  connection,
  busy,
  onSave,
  selectableContexts,
}: EditFormProps & { selectableContexts: SelectableContext[] }) => {
  const [contexts, setContexts] = useState(connection.allowed_contexts);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await onSave({ allowed_contexts: contexts });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" aria-busy={busy}>
      {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}
      <AgentContextPicker
        idPrefix="edit-contexts"
        contexts={selectableContexts}
        value={contexts}
        onChange={setContexts}
        disabled={busy}
      />
      <Button type="submit" disabled={busy || contexts.length === 0} className={OVERLAY_PRIMARY_BUTTON_CLASS}>
        {busy ? 'Guardando…' : 'Guardar'}
      </Button>
    </form>
  );
};

type ConnectionsPanelProps = {
  initialKeys: ApiKeySummary[];
  initialOAuthGrants?: OAuthGrantSummary[];
  selectableContexts: SelectableContext[];
};

export default function ConnectionsPanel({
  initialKeys,
  initialOAuthGrants = [],
  selectableContexts,
}: ConnectionsPanelProps) {
  const [connections, setConnections] = useState<Connection[]>(() => [
    ...initialKeys.map(fromApiKey),
    ...initialOAuthGrants.map(fromOAuthGrant),
  ]);
  const [createOpen, setCreateOpen] = useState(false);
  // The target outlives `openAction`, so the overlay keeps its content while it closes.
  const [target, setTarget] = useState<Connection | null>(null);
  const [openAction, setOpenAction] = useState<ConnectionAction | null>(null);
  const [saving, setSaving] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const keys = connections.filter((connection) => connection.kind === 'api_key');
  const apps = connections.filter((connection) => connection.kind === 'oauth_grant');

  const openCreate = useCallback(() => setCreateOpen(true), []);
  const primaryActionIcon = useMemo(() => <Plus data-icon="inline-start" />, []);
  useRegisterToolbarActions({
    primaryAction: {
      label: PAGE_CREATE_ACTION.connection.label,
      onClick: openCreate,
      icon: primaryActionIcon,
    },
  });

  const handleAction = (action: ConnectionAction, connection: Connection) => {
    setTarget(connection);
    setRevokeError(null);
    setOpenAction(action);
  };

  const closeAction = (open: boolean) => {
    if (!open) setOpenAction(null);
  };

  const updateConnection = (connection: Connection, patch: Partial<Connection>) =>
    setConnections((prev) =>
      prev.map((item) => (isSameConnection(item, connection) ? { ...item, ...patch } : item)),
    );

  const handleCreate = async (values: NewConnectionValues): Promise<string> => {
    const { token, ...summary } = await clientFetchFromApi<ApiKeySummary & { token: string }>(
      '/api/account/api-keys',
      { method: 'POST', body: JSON.stringify(values) },
    );
    setConnections((prev) => [fromApiKey(summary), ...prev]);
    return token;
  };

  const handleSave: EditFormProps['onSave'] = async (patch) => {
    if (!target) return;
    setSaving(true);
    try {
      const saved = await clientFetchFromApi<Partial<Pick<Connection, 'name' | 'allowed_contexts'>>>(
        connectionEndpoint(target),
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      updateConnection(
        target,
        'name' in patch ? patch : { allowed_contexts: saved.allowed_contexts ?? patch.allowed_contexts },
      );
      toast.success('Conexión actualizada');
      setOpenAction(null);
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async () => {
    if (!target) return;
    setRevokeError(null);
    try {
      await clientFetchFromApi(connectionEndpoint(target), { method: 'DELETE' });
      updateConnection(target, { revoked_at: new Date().toISOString() });
      toast.success('Conexión revocada');
      setOpenAction(null);
    } catch (error) {
      setRevokeError(error instanceof Error ? error.message : 'No se pudo revocar');
    }
  };

  return (
    <div className="space-y-5">
      <GlassCard
        title="Llaves de acceso"
        subtitle="Con una llave, un asistente como Claude o Cursor consulta tus finanzas."
        icon={KeyRound}
      >
        {keys.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            message="Aún no tienes llaves"
            description="Agrega una conexión para que un asistente consulte MiCasa."
            action={{ label: PAGE_CREATE_ACTION.connection.label, onClick: openCreate }}
            className="py-6"
          />
        ) : (
          <ConnectionList connections={keys} selectableContexts={selectableContexts} onAction={handleAction} />
        )}
      </GlassCard>

      <GlassCard
        title="Apps conectadas"
        subtitle="Asistentes que entraron con tu cuenta, como ChatGPT. Revoca los que ya no uses."
        icon={Plug}
      >
        {apps.length === 0 ? (
          <EmptyState
            icon={Plug}
            message="Aún no hay apps conectadas"
            description="Aparecen aquí cuando autorizas una con tu cuenta."
            className="py-6"
          />
        ) : (
          <ConnectionList connections={apps} selectableContexts={selectableContexts} onAction={handleAction} />
        )}
      </GlassCard>

      <ConnectionGuides />

      <CreateConnectionOverlay
        open={createOpen}
        onOpenChange={setCreateOpen}
        selectableContexts={selectableContexts}
        onCreate={handleCreate}
      />

      <ResponsiveOverlay
        open={openAction === 'rename'}
        onOpenChange={closeAction}
        title="Cambiar nombre"
        description="El nombre con el que reconoces esta conexión."
        busy={saving}
      >
        {target ? <RenameForm connection={target} busy={saving} onSave={handleSave} /> : null}
      </ResponsiveOverlay>

      <ResponsiveOverlay
        open={openAction === 'contexts'}
        onOpenChange={closeAction}
        title="Qué puede ver"
        description="Las cuentas y casas que esta conexión puede consultar."
        busy={saving}
      >
        {target ? (
          <ContextsForm
            connection={target}
            busy={saving}
            onSave={handleSave}
            selectableContexts={selectableContexts}
          />
        ) : null}
      </ResponsiveOverlay>

      <ConfirmDeleteDialog
        open={openAction === 'revoke'}
        onOpenChange={closeAction}
        onConfirm={handleRevoke}
        title="Revocar conexión"
        description={
          target?.kind === 'oauth_grant'
            ? 'Dejará de funcionar de inmediato. Para volver a usarla tendrás que autorizarla otra vez.'
            : 'Dejará de funcionar de inmediato y no se puede deshacer.'
        }
        itemName={target?.name}
        error={revokeError}
        confirmLabel="Revocar"
        loadingLabel="Revocando…"
      />
    </div>
  );
}
