'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { downloadWalletImportCsvTemplate } from '@/lib/finance/wallet-movements-csv';
import type { FinanceContextType } from '@/types/finance-context';
import type { WalletImportResult } from '@/types/wallet-movements';

export type WalletImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  walletId: number;
  context: FinanceContextType;
  onSuccess: () => Promise<void> | void;
};

const readFileAsText = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer el archivo'));
    reader.readAsText(file);
  });

const WalletImportDialog = ({
  open,
  onOpenChange,
  walletId,
  context,
  onSuccess,
}: WalletImportDialogProps) => {
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<WalletImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);

  const resetForm = useCallback(() => {
    setFile(null);
    setResult(null);
    setError(null);
    setFileInputKey((k) => k + 1);
  }, []);

  const prevOpenRef = useRef(open);
  useEffect(() => {
    if (prevOpenRef.current && !open) {
      resetForm();
    }
    prevOpenRef.current = open;
  }, [open, resetForm]);

  const handleImport = async () => {
    if (!file) return;
    try {
      setSubmitting(true);
      setError(null);
      const csv = await readFileAsText(file);
      const response = await clientFetchFromApi<WalletImportResult>(
        `/api/wallets/${walletId}/import`,
        {
          method: 'POST',
          body: JSON.stringify({ csv }),
        },
        context,
      );
      setResult(response);
      if (response.imported > 0) {
        toast.success(
          `Importación lista: ${response.imported} ${
            response.imported === 1 ? 'movimiento creado' : 'movimientos creados'
          }${
            response.skipped > 0
              ? `, ${response.skipped} ${response.skipped === 1 ? 'omitido' : 'omitidos'}`
              : ''
          }`,
        );
        await onSuccess();
      }
    } catch (err) {
      setError(walletErrorMessage(err, 'No se pudo importar el CSV. Intenta de nuevo.'));
    } finally {
      setSubmitting(false);
    }
  };

  const hasResult = result != null;
  const errorRows = [...(result?.errors ?? [])].sort((a, b) => a.line - b.line);

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title="Importar movimientos"
      description="Sube un CSV de gastos e ingresos para registrarlos en esta billetera."
      busy={submitting}
      dismissLabel={hasResult ? 'Cerrar' : 'Cancelar'}
    >
      <div className="flex flex-col gap-4">
        <OverlayHint>
          El archivo lleva cinco columnas, en este orden: fecha (AAAA-MM-DD),
          descripción, monto, categoría y tipo. En tipo escribe{' '}
          <code className="font-mono">expense</code> para un gasto o{' '}
          <code className="font-mono">income</code> para un ingreso. La plantilla
          ya trae los encabezados. Los gastos quedan pagados con esta billetera y
          los ingresos aumentan su saldo.
        </OverlayHint>

        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <div className="space-y-2 px-3 py-2.5">
            <Label
              htmlFor="wallet-import-file"
              className="text-sm font-medium text-foreground"
            >
              Archivo CSV
            </Label>
            <Input
              key={fileInputKey}
              id="wallet-import-file"
              type="file"
              accept=".csv,text/csv"
              className="cursor-pointer"
              disabled={submitting}
              aria-invalid={Boolean(result && result.errors.length > 0)}
              aria-describedby={
                result && result.errors.length > 0
                  ? 'wallet-import-field-errors'
                  : undefined
              }
              onChange={(e) => {
                const f = e.target.files?.[0];
                setFile(f ?? null);
                setResult(null);
                setError(null);
              }}
            />
          </div>
          <div className="px-1.5 py-1">
            <Button
              type="button"
              variant="ghost"
              className="h-11 gap-2 text-primary-text md:h-9"
              onClick={() => downloadWalletImportCsvTemplate()}
            >
              <Download
                className="h-3.5 w-3.5"
                aria-hidden
                data-icon="inline-start"
              />
              Descargar plantilla
            </Button>
          </div>
        </div>

        {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}

        {result ? (
          <div
            className={`${OVERLAY_GROUPED_CARD_CLASS} p-3 text-sm`}
            role="status"
            aria-live="polite"
          >
            <p className="font-medium">
              {result.imported === 0 ? 'No se importó ningún movimiento. ' : null}
              Importados: {result.imported} · Omitidos: {result.skipped}
            </p>
            {result.errors.length > 0 ? (
              <div
                className="mt-2 space-y-1"
                role="alert"
                id="wallet-import-field-errors"
              >
                <p className="text-xs font-medium text-muted-foreground">
                  Filas con error
                </p>
                <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-4 text-xs text-status-overdue">
                  {errorRows.slice(0, 50).map((e, idx) => (
                    <li key={idx}>
                      Línea {e.line}: {e.message}
                    </li>
                  ))}
                  {result.errors.length > 50 ? (
                    <li>… y {result.errors.length - 50} más</li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <Button
            type="button"
            onClick={handleImport}
            disabled={submitting || !file}
            className={OVERLAY_PRIMARY_BUTTON_CLASS}
          >
            {submitting ? 'Importando…' : 'Importar CSV'}
          </Button>
        )}
      </div>
    </ResponsiveOverlay>
  );
};

export default WalletImportDialog;
