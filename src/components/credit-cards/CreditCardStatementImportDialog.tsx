'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Download, FileText, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { ToggleField } from '@/components/ui/toggle';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  previewCreditCardStatement,
  uploadCreditCardStatement,
} from '@/lib/api/credit-cards';
import type { ClientApiError } from '@/lib/api/client-fetch';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import type { FinanceContextType } from '@/types/finance-context';
import type {
  CategoryOption,
  CreditCardStatementImportListItem,
  CreditCardStatementImportPreviewResponse,
  StatementImportPreviewMovement,
} from '@/types/catalog';
import { Money } from '@/components/money';
import { StatusChip } from '@/components/glass/StatusChip';
import { debtAfterImport } from '@/components/credit-cards/debt-after-import';
import { CategorySelectGroups } from '@/components/categories/CategoryGroupedSelect';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OverlayErrorBanner,
  OverlayHint,
  OverlaySectionLabel,
  OverlayWarning,
} from '@/components/overlay/overlay-form';

type Provider = 'MERCADO_PAGO' | 'CA_DEPARTAMENTAL' | 'CA_EFECTIVO' | 'DIDI_CARD' | 'LIVERPOOL';

/** Rows shown before "Ver N más". */
const VISIBLE_ROWS = 8;

type ImportStep = 'upload' | 'preview';

const PROVIDER_OPTIONS: { value: Provider; label: string }[] = [
  { value: 'MERCADO_PAGO', label: 'Mercado Pago' },
  { value: 'CA_DEPARTAMENTAL', label: 'C&A Departamental' },
  { value: 'CA_EFECTIVO', label: 'C&A Efectivo' },
  { value: 'DIDI_CARD', label: 'DiDi Card' },
  { value: 'LIVERPOOL', label: 'Liverpool' },
];

const VALID_STATEMENT_PROVIDERS = new Set<Provider>(
  PROVIDER_OPTIONS.map((o) => o.value),
);

const PROVIDER_LABEL: Record<string, string> = {
  MERCADO_PAGO: 'Mercado Pago',
  CA_DEPARTAMENTAL: 'C&A Departamental',
  CA_EFECTIVO: 'C&A Efectivo',
  DIDI_CARD: 'DiDi Card',
  LIVERPOOL: 'Liverpool',
};

const MOVEMENT_KIND_LABEL: Record<StatementImportPreviewMovement['kind'], string> = {
  charge: 'Cargo',
  payment: 'Pago',
  msi_installment: 'Cuota MSI',
};

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** What went wrong, in the sheet: the server's message plus its hints. */
const importErrorText = (err: unknown, fallback: string) => {
  const e = err as ClientApiError;
  return [e.message || fallback, e.hint, e.parse_warnings?.filter(Boolean).join(' · ')]
    .filter(Boolean)
    .join(' ');
};

export type CreditCardStatementImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  creditCardId: number;
  context: FinanceContextType;
  categoryOptions: CategoryOption[];
  statementImports: CreditCardStatementImportListItem[];
  walletProviderIconKey: string | null;
  walletName: string;
  /** Debt recorded today, for the before and after of an import. */
  currentDebt: number;
  onSuccess: () => Promise<void>;
  onDownloadImport: (importId: number) => Promise<void>;
  onRollbackClick: (importId: number) => void;
};

const CreditCardStatementImportDialog = ({
  open,
  onOpenChange,
  creditCardId,
  context,
  categoryOptions,
  statementImports,
  walletProviderIconKey,
  walletName,
  currentDebt,
  onSuccess,
  onDownloadImport,
  onRollbackClick,
}: CreditCardStatementImportDialogProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<ImportStep>('upload');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [provider, setProvider] = useState<Provider>('MERCADO_PAGO');
  const [importCategoryId, setImportCategoryId] = useState('');
  const [storePdf, setStorePdf] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importCharges, setImportCharges] = useState(true);
  const [importPayments, setImportPayments] = useState(true);
  const [importMsiSchedule, setImportMsiSchedule] = useState(true);
  const [adjustWalletDebt, setAdjustWalletDebt] = useState(true);
  const [preview, setPreview] = useState<CreditCardStatementImportPreviewResponse | null>(
    null,
  );
  const [showAllRows, setShowAllRows] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const prevOpenForProviderRef = useRef(false);

  const resetForm = useCallback(() => {
    setStep('upload');
    setImportFile(null);
    setImportCategoryId('');
    setStorePdf(false);
    setSkipDuplicates(true);
    setImportCharges(true);
    setImportPayments(true);
    setImportMsiSchedule(true);
    setAdjustWalletDebt(true);
    setPreview(null);
    setOptionsOpen(false);
    setShowAllRows(false);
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

  useEffect(() => {
    if (open && !prevOpenForProviderRef.current) {
      const fromWallet: Provider | null =
        walletProviderIconKey === 'DIDI' ||
        walletName.toLowerCase().includes('didi')
          ? 'DIDI_CARD'
          : walletProviderIconKey === 'LIVERPOOL' ||
              walletName.toLowerCase().includes('liverpool')
            ? 'LIVERPOOL'
            : null;
      const lastProv = statementImports[0]?.provider;
      const fromHistory: Provider | null =
        lastProv && VALID_STATEMENT_PROVIDERS.has(lastProv as Provider)
          ? (lastProv as Provider)
          : null;
      setProvider(fromWallet ?? fromHistory ?? 'MERCADO_PAGO');
    }
    prevOpenForProviderRef.current = open;
  }, [open, walletProviderIconKey, walletName, statementImports]);

  const buildFormData = useCallback(() => {
    const formData = new FormData();
    if (!importFile) return formData;
    formData.append('file', importFile);
    formData.append('provider', provider);
    return formData;
  }, [importFile, provider]);

  const handlePreview = async () => {
    if (!importFile) {
      toast.error('Elige un PDF de estado de cuenta');
      return;
    }
    try {
      setSubmitting(true);
      setError(null);
      const result = await previewCreditCardStatement(
        creditCardId,
        buildFormData(),
        context,
      );
      setPreview(result);
      setStep('preview');
    } catch (err) {
      setError(importErrorText(err, 'No se pudo analizar el PDF'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleImport = async () => {
    if (!importFile) {
      toast.error('Elige un PDF de estado de cuenta');
      return;
    }
    try {
      setSubmitting(true);
      setError(null);
      const formData = buildFormData();
      if (!storePdf) {
        formData.append('store_file', 'false');
      }
      if (skipDuplicates) {
        formData.append('skip_duplicates', 'true');
      }
      if (!importCharges) {
        formData.append('import_charges', 'false');
      }
      if (!importPayments) {
        formData.append('import_payments', 'false');
      }
      if (!importMsiSchedule) {
        formData.append('import_msi_schedule', 'false');
      }
      if (!adjustWalletDebt) {
        formData.append('adjust_wallet_debt', 'false');
      }
      if (importCategoryId) {
        formData.append('category_id', importCategoryId);
      }

      const result = await uploadCreditCardStatement(creditCardId, formData, context);

      const parts = [
        plural(result.expenses_created, 'gasto', 'gastos'),
        result.payments_created > 0 ? plural(result.payments_created, 'pago', 'pagos') : null,
        result.scheduled_created > 0
          ? plural(result.scheduled_created, 'cuota programada', 'cuotas programadas')
          : null,
      ].filter(Boolean);

      toast.success(
        `Importación lista: ${parts.join(', ')}${
          result.duplicates_skipped
            ? ` · ${plural(result.duplicates_skipped, 'duplicado omitido', 'duplicados omitidos')}`
            : ''
        }`,
      );
      resetForm();
      await onSuccess();
      onOpenChange(false);
    } catch (err) {
      setError(importErrorText(err, 'No se pudo importar el PDF'));
    } finally {
      setSubmitting(false);
    }
  };

  const advancedOptionsActive = storePdf || !skipDuplicates;
  const previewMovements = preview?.movements ?? [];
  const chargeCount = previewMovements.filter((m) => m.kind === 'charge').length;
  const paymentCount = previewMovements.filter((m) => m.kind === 'payment').length;
  const msiCount = previewMovements.filter((m) => m.kind === 'msi_installment').length;

  const hasTotals =
    preview != null &&
    (preview.total_due != null ||
      preview.minimum_payment != null ||
      preview.payment_due_date != null);
  const nothingToImport = preview != null && previewMovements.length === 0 && !hasTotals;
  const debtAfter = preview ? debtAfterImport(preview.provider, preview.total_due) : null;

  const title =
    step === 'preview' ? 'Revisar importación' : 'Importar estado de cuenta';

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={`Sube el PDF del estado de cuenta${walletName ? ` de ${walletName}` : ''}, revisa los movimientos y confirma la importación.`}
      busy={submitting}
    >
      {({ handleSelectOpenChange }) => (
        <div className="flex flex-col gap-4">
          {step === 'preview' ? (
            <Button
              type="button"
              variant="ghost"
              className="-ml-2 h-11 self-start px-2 text-sm"
              onClick={() => {
                setError(null);
                setStep('upload');
              }}
              disabled={submitting}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden data-icon="inline-start" />
              Cambiar archivo
            </Button>
          ) : walletName ? (
            <p className="truncate text-center text-xs text-muted-foreground">
              {walletName}
            </p>
          ) : null}

          {step === 'upload' ? (
            <>
              <div className={OVERLAY_GROUPED_CARD_CLASS}>
                <GroupedRow label="Proveedor">
                  <Select
                    value={provider}
                    onOpenChange={handleSelectOpenChange}
                    onValueChange={(v) => setProvider(v as Provider)}
                    disabled={submitting}
                  >
                    <SelectTrigger
                      id="statement-provider"
                      className={OVERLAY_ROW_TRIGGER_CLASS}
                      aria-label="Seleccionar proveedor"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROVIDER_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </GroupedRow>

                <GroupedRow label="Categoría">
                  <Select
                    value={importCategoryId || '__default__'}
                    onOpenChange={handleSelectOpenChange}
                    onValueChange={(v) =>
                      setImportCategoryId(v === '__default__' ? '' : v)
                    }
                    disabled={submitting}
                  >
                    <SelectTrigger
                      id="statement-category"
                      className={OVERLAY_ROW_TRIGGER_CLASS}
                      aria-label="Seleccionar categoría (opcional)"
                    >
                      <SelectValue placeholder="Predeterminada" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__default__">Predeterminada</SelectItem>
                      <CategorySelectGroups categories={categoryOptions} />
                    </SelectContent>
                  </Select>
                </GroupedRow>

                <div className="px-3 py-2.5">
                  <input
                    id="statement-pdf-file"
                    key={fileInputKey}
                    ref={fileInputRef}
                    type="file"
                    accept="application/pdf"
                    className="sr-only"
                    disabled={submitting}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      setImportFile(f ?? null);
                      setPreview(null);
                      setError(null);
                    }}
                  />
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => fileInputRef.current?.click()}
                    className={cn(
                      'flex w-full items-center gap-3 min-h-11 rounded-xl border border-dashed px-3 py-3 text-left transition-colors',
                      importFile
                        ? 'border-primary/40 hover:bg-muted/40'
                        : 'border-border/60 hover:bg-muted/40',
                    )}
                    aria-label={
                      importFile
                        ? `PDF seleccionado: ${importFile.name}. Cambiar archivo`
                        : 'Elegir PDF del estado de cuenta'
                    }
                  >
                    <span
                      className={cn(
                        'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                        importFile
                          ? 'bg-status-info/15 text-status-info'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      <FileText className="h-4 w-4" aria-hidden data-icon="inline-start" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {importFile ? importFile.name : 'Elegir PDF'}
                      </span>
                      <span className="block text-caption text-muted-foreground">
                        {importFile
                          ? `${(importFile.size / 1024).toFixed(0)} KB · Toca para cambiar`
                          : 'Estado de cuenta en PDF'}
                      </span>
                    </span>
                  </button>
                </div>
              </div>

              <Collapsible open={optionsOpen} onOpenChange={setOptionsOpen}>
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-11 w-full justify-between px-2 text-sm font-medium text-muted-foreground"
                    aria-expanded={optionsOpen}
                  >
                    <span className="flex items-center gap-2">
                      Opciones
                      {advancedOptionsActive ? (
                        <StatusChip tone="info">Activas</StatusChip>
                      ) : null}
                    </span>
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 shrink-0 transition-transform',
                        optionsOpen && 'rotate-180',
                      )}
                      aria-hidden
                      data-icon="inline-end"
                    />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-1">
                  <div className={cn(OVERLAY_GROUPED_CARD_CLASS, 'py-1')}>
                    <ToggleField
                      layout="row"
                      className="px-3"
                      label="Guardar PDF"
                      helper="Podrás descargarlo después desde esta tarjeta"
                      checked={storePdf}
                      onCheckedChange={setStorePdf}
                      disabled={submitting}
                      aria-label="Guardar PDF"
                    />
                    <ToggleField
                      layout="row"
                      className="px-3"
                      label="Omitir duplicados"
                      helper="Misma fecha, monto y descripción"
                      checked={skipDuplicates}
                      onCheckedChange={setSkipDuplicates}
                      disabled={submitting}
                      aria-label="Omitir duplicados"
                    />
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </>
          ) : (
            <>
              {nothingToImport ? (
                <OverlayErrorBanner>
                  Este PDF no parece un estado de cuenta de {PROVIDER_LABEL[provider]}: no trae
                  movimientos ni totales. Cambia el archivo o el proveedor.
                </OverlayErrorBanner>
              ) : preview && preview.warnings.length > 0 ? (
                <OverlayWarning>{preview.warnings.join(' · ')}</OverlayWarning>
              ) : null}

              {preview && hasTotals ? (
                <dl className={cn(OVERLAY_GROUPED_CARD_CLASS, 'text-sm')}>
                  {[
                    {
                      label: 'Vence',
                      value: preview.payment_due_date ? formatDate(preview.payment_due_date) : null,
                    },
                    {
                      label: 'Total',
                      value: preview.total_due != null ? formatCurrency(preview.total_due) : null,
                    },
                    {
                      label: 'Mínimo',
                      value:
                        preview.minimum_payment != null
                          ? formatCurrency(preview.minimum_payment)
                          : null,
                    },
                  ]
                    .filter((row) => row.value != null)
                    .map((row) => (
                      <div
                        key={row.label}
                        className="flex min-h-11 items-center justify-between gap-3 px-3"
                      >
                        <dt className="text-muted-foreground">{row.label}</dt>
                        <dd className="font-semibold tabular-nums">{row.value}</dd>
                      </div>
                    ))}
                </dl>
              ) : null}

              {previewMovements.length > 0 ? (
                <div className="space-y-1.5">
                  <OverlaySectionLabel>Qué importar</OverlaySectionLabel>
                  <div className={OVERLAY_GROUPED_CARD_CLASS}>
                    {[
                      {
                        id: 'import-charges',
                        label: 'Cargos',
                        count: chargeCount,
                        helper: 'Compras y gastos del periodo',
                        checked: importCharges,
                        onChange: setImportCharges,
                      },
                      {
                        id: 'import-payments',
                        label: 'Pagos',
                        count: paymentCount,
                        helper: 'Abonos registrados como ya pagados',
                        checked: importPayments,
                        onChange: setImportPayments,
                      },
                      {
                        id: 'import-msi',
                        label: 'Cuotas MSI',
                        count: msiCount,
                        helper: 'Calendario futuro sin crear compras',
                        checked: importMsiSchedule,
                        onChange: setImportMsiSchedule,
                      },
                    ]
                      .filter((row) => row.count > 0)
                      .map((row) => (
                        <label
                          key={row.id}
                          htmlFor={row.id}
                          className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5"
                        >
                          <Checkbox
                            id={row.id}
                            checked={row.checked}
                            onCheckedChange={(v) => row.onChange(v === true)}
                            disabled={submitting}
                            className="mt-0.5"
                          />
                          <span className="min-w-0 space-y-0.5">
                            <span className="block text-sm font-medium leading-none">
                              {row.label} ({row.count})
                            </span>
                            <span className="block text-caption text-muted-foreground">
                              {row.helper}
                            </span>
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              ) : null}

              {nothingToImport ? null : (
                <div className="space-y-1.5">
                  <ToggleField
                    layout="row"
                    className="px-3"
                    label="Ajustar deuda de la tarjeta"
                    helper="Desactiva para importar solo como bitácora sin mover saldos"
                    checked={adjustWalletDebt}
                    onCheckedChange={setAdjustWalletDebt}
                    disabled={submitting}
                    aria-label="Ajustar deuda de la tarjeta"
                  />
                  <OverlayHint role="status" className="px-3">
                    {!adjustWalletDebt ? (
                      <>La deuda se queda en {formatCurrency(currentDebt)}.</>
                    ) : debtAfter != null ? (
                      <>
                        Deuda:{' '}
                        <span className="font-semibold text-foreground">
                          {formatCurrency(currentDebt)} → {formatCurrency(debtAfter)}
                        </span>
                      </>
                    ) : (
                      <>
                        Hoy debes {formatCurrency(currentDebt)}. Cambiará según el saldo y los
                        movimientos del estado de cuenta.
                      </>
                    )}
                  </OverlayHint>
                </div>
              )}

              {previewMovements.length > 0 ? (
                <div
                  className="space-y-1.5"
                  role="region"
                  aria-label="Movimientos detectados"
                >
                  <OverlaySectionLabel>Movimientos</OverlaySectionLabel>
                  <ul className={OVERLAY_GROUPED_CARD_CLASS}>
                    {(showAllRows
                      ? previewMovements
                      : previewMovements.slice(0, VISIBLE_ROWS)
                    ).map((row, index) => (
                      <li
                        key={`${row.kind}-${row.payment_date}-${row.amount}-${index}`}
                        className="flex items-start gap-2 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{row.description}</p>
                          <p className="text-caption text-muted-foreground">
                            {MOVEMENT_KIND_LABEL[row.kind]} · {formatDate(row.payment_date)}
                            {row.installment_current != null && row.installment_total != null
                              ? ` · ${row.installment_current}/${row.installment_total}`
                              : ''}
                          </p>
                        </div>
                        <Money value={row.amount} tone="neutral" />
                      </li>
                    ))}
                  </ul>
                  {previewMovements.length > VISIBLE_ROWS ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 w-full rounded-xl"
                      aria-expanded={showAllRows}
                      onClick={() => setShowAllRows((value) => !value)}
                    >
                      {showAllRows
                        ? 'Ver menos'
                        : `Ver ${previewMovements.length - VISIBLE_ROWS} más`}
                    </Button>
                  ) : null}
                </div>
              ) : nothingToImport ? null : (
                <OverlayHint>
                  Este PDF trae los totales del corte pero no movimientos: se guardarán solo los
                  totales.
                </OverlayHint>
              )}
            </>
          )}

          {step === 'upload' && statementImports.length > 0 ? (
            <div
              className="space-y-1.5"
              role="region"
              aria-label="Importaciones recientes"
            >
              <OverlaySectionLabel>Recientes</OverlaySectionLabel>
              <ul className={OVERLAY_GROUPED_CARD_CLASS}>
                {statementImports.map((row) => {
                  const periodLabel =
                    row.period_start && row.period_end
                      ? `${formatDate(row.period_start.slice(0, 10))} – ${formatDate(row.period_end.slice(0, 10))}`
                      : 'Sin periodo';

                  return (
                    <li
                      key={row.id}
                      className="flex items-center gap-2 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{periodLabel}</p>
                        <p className="truncate text-caption text-muted-foreground">
                          {PROVIDER_LABEL[row.provider] ?? row.provider}
                          {' · '}
                          {row.expense_count} gasto{row.expense_count === 1 ? '' : 's'}
                          {row.total_due != null
                            ? ` · ${formatCurrency(row.total_due)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {row.has_file ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-11"
                            onClick={() => onDownloadImport(row.id)}
                            aria-label="Descargar PDF"
                          >
                            <Download className="h-4 w-4" data-icon="inline-start" />
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-11 text-muted-foreground hover:text-destructive"
                          onClick={() => onRollbackClick(row.id)}
                          aria-label="Revertir importación"
                        >
                          <Undo2 className="h-4 w-4" data-icon="inline-start" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}

          {step === 'upload' ? (
            <Button
              type="button"
              onClick={() => void handlePreview()}
              disabled={submitting || !importFile}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {submitting ? 'Analizando…' : 'Analizar PDF'}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => void handleImport()}
              disabled={submitting || nothingToImport}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {submitting ? 'Importando…' : 'Confirmar importación'}
            </Button>
          )}
        </div>
      )}
    </ResponsiveOverlay>
  );
};

export default CreditCardStatementImportDialog;
