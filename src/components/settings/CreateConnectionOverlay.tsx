'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlayWarning,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import AgentContextPicker, { useDefaultContextSelection } from '@/components/settings/AgentContextPicker';
import { copyToClipboard } from '@/components/settings/copy-to-clipboard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ToggleField } from '@/components/ui/toggle';
import type { AgentContextEntry } from '@/schemas/agent-context.schema';
import type { SelectableContext } from '@/types/agent-context';

export type NewConnectionValues = {
  name: string;
  scopes: string[];
  allowed_contexts: AgentContextEntry[];
  expires_in_days: number | null;
};

const EXPIRY_OPTIONS: Array<{ value: string; label: string; days: number | null }> = [
  { value: '30', label: 'En 30 días', days: 30 },
  { value: '90', label: 'En 90 días', days: 90 },
  { value: '365', label: 'En 1 año', days: 365 },
  { value: 'never', label: 'Nunca', days: null },
];
const DEFAULT_EXPIRY = '90';

const NewConnectionForm = ({
  selectableContexts,
  onSubmit,
  onSelectOpenChange,
  busy,
}: {
  selectableContexts: SelectableContext[];
  onSubmit: (values: NewConnectionValues) => Promise<void>;
  onSelectOpenChange: (open: boolean) => void;
  busy: boolean;
}) => {
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [allowWrite, setAllowWrite] = useState(false);
  const [expiry, setExpiry] = useState(DEFAULT_EXPIRY);
  const [contexts, setContexts] = useDefaultContextSelection(selectableContexts);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setApiError(null);
    if (!name.trim()) {
      setNameError('Ponle un nombre para reconocerla');
      document.getElementById('connection-name')?.focus();
      return;
    }
    if (contexts.length === 0) return;
    try {
      await onSubmit({
        name: name.trim(),
        scopes: allowWrite ? ['read', 'write'] : ['read'],
        allowed_contexts: contexts,
        expires_in_days: EXPIRY_OPTIONS.find((option) => option.value === expiry)?.days ?? null,
      });
    } catch (error) {
      setApiError(error instanceof Error ? error.message : 'No se pudo agregar la conexión');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" aria-busy={busy} noValidate>
      {apiError ? <OverlayErrorBanner>{apiError}</OverlayErrorBanner> : null}
      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <div>
          <GroupedRow label="Nombre" htmlFor="connection-name">
            <Input
              id="connection-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(null);
              }}
              placeholder="Claude, ChatGPT, Cursor…"
              maxLength={60}
              disabled={busy}
              autoComplete="off"
              autoFocus
              className={OVERLAY_ROW_INPUT_CLASS}
              aria-invalid={!!nameError}
              aria-describedby={nameError ? 'connection-name-error' : undefined}
            />
          </GroupedRow>
          {nameError ? (
            <p id="connection-name-error" className="px-3 pb-2 text-sm text-destructive" role="alert">
              {nameError}
            </p>
          ) : null}
        </div>
        <GroupedRow label="Vence" htmlFor="connection-expiry">
          <Select value={expiry} onValueChange={setExpiry} onOpenChange={onSelectOpenChange} disabled={busy}>
            <SelectTrigger id="connection-expiry" className={OVERLAY_ROW_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </GroupedRow>
        <ToggleField
          className="px-3 py-3"
          label="Puede registrar cambios"
          helper="Compras, pagos y ajustes. Si lo dejas apagado, solo consulta."
          checked={allowWrite}
          onCheckedChange={setAllowWrite}
          disabled={busy}
        />
      </div>
      <AgentContextPicker
        idPrefix="create-key"
        contexts={selectableContexts}
        value={contexts}
        onChange={setContexts}
        disabled={busy}
      />
      <Button type="submit" disabled={busy || contexts.length === 0} className={OVERLAY_PRIMARY_BUTTON_CLASS}>
        {busy ? 'Agregando…' : 'Agregar conexión'}
      </Button>
    </form>
  );
};

/** New connection: the form, then the key, shown once. Leaving before copying it asks first. */
export function CreateConnectionOverlay({
  open,
  onOpenChange,
  selectableContexts,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectableContexts: SelectableContext[];
  /** Resolves to the key, which the server never shows again. */
  onCreate: (values: NewConnectionValues) => Promise<string>;
}) {
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const close = () => {
    onOpenChange(false);
    setToken(null);
    setCopied(false);
    setLeaving(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (next) return onOpenChange(true);
    if (token && !copied) return setLeaving(true);
    close();
  };

  const handleSubmit = async (values: NewConnectionValues) => {
    setBusy(true);
    try {
      setToken(await onCreate(values));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (token && (await copyToClipboard(token, 'Llave copiada'))) {
      setCopied(true);
      setLeaving(false);
    }
  };

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={handleOpenChange}
      title={token ? 'Tu llave' : 'Agregar conexión'}
      description={
        token ? 'Copia la llave: solo se muestra una vez.' : 'Crea una llave para conectar un asistente.'
      }
      dismissLabel={token ? 'Cerrar' : 'Cancelar'}
      busy={busy}
    >
      {({ handleSelectOpenChange }) =>
        token ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              Cópiala ahora y pégala en tu asistente. No se vuelve a mostrar: si la pierdes, agrega otra conexión.
            </p>
            <GlassInset>
              <p
                className="font-mono text-sm break-all text-foreground select-all"
                onCopy={() => setCopied(true)}
              >
                {token}
              </p>
            </GlassInset>
            {leaving && !copied ? <OverlayWarning>Aún no copias la llave.</OverlayWarning> : null}
            {copied ? (
              <Button type="button" onClick={close} className={OVERLAY_PRIMARY_BUTTON_CLASS}>
                <Check className="size-4" aria-hidden /> Listo
              </Button>
            ) : (
              <Button type="button" onClick={() => void handleCopy()} className={OVERLAY_PRIMARY_BUTTON_CLASS}>
                <Copy className="size-4" aria-hidden /> Copiar llave
              </Button>
            )}
            {leaving && !copied ? (
              <Button type="button" variant="ghost" onClick={close} className={OVERLAY_SECONDARY_BUTTON_CLASS}>
                Cerrar sin copiar
              </Button>
            ) : null}
            {copied ? <OverlayHint>Guárdala en un lugar seguro.</OverlayHint> : null}
          </div>
        ) : (
          <NewConnectionForm
            selectableContexts={selectableContexts}
            onSubmit={handleSubmit}
            onSelectOpenChange={handleSelectOpenChange}
            busy={busy}
          />
        )
      }
    </ResponsiveOverlay>
  );
}
