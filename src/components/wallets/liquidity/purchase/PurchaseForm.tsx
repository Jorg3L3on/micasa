'use client';

import { useId } from 'react';
import { Minus, Plus, ShoppingBag } from 'lucide-react';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { SegmentedControl } from '@/components/segmented-control';
import { InCardTabs } from '@/components/glass/InCardTabs';
import { WalletSelect } from '@/components/glass/WalletSelect';
import {
  AmountRow,
  DateStepper,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayWarning,
} from '@/components/overlay/overlay-form';
import { SectionHeader } from '@/components/section-header';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { MSI_MONTH_OPTIONS } from '@/lib/finance/purchase-simulation/constants';
import type { PurchaseSimulationResult, SimulationWallet } from '@/lib/finance/purchase-simulation/simulate';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { PURCHASE_COPY as C } from '@/components/wallets/liquidity/purchase/copy';
import { roomiestCard, type PurchaseDraft, type PurchaseMode } from '@/components/wallets/liquidity/purchase/use-purchase-simulation';

const CHIP = 'min-h-11 border border-border/60 bg-foreground/[0.03] px-3 font-semibold text-foreground transition-colors hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

const NEW_CREDIT_TERMS = [12, 24, 36, 48, 60, 72];
const CARD_CREDIT_TERMS = [3, 6, 12, 18, 24];

export const EXAMPLES: { label: string; patch: Partial<PurchaseDraft> }[] = [
  { label: 'Celular a 12 MSI', patch: { name: 'Celular', total: 12000, mode: 'msi', months: 12 } },
  { label: 'Viaje de contado', patch: { name: 'Viaje', total: 15000, mode: 'contado' } },
  { label: 'Auto a crédito', patch: { name: 'Auto', total: 300000, mode: 'credito', lender: 'new', creditMonths: 48, rate: 13.9, down: null, extra: 2500 } },
];

const MoneyRow = ({ label, value, onChange, trailing }: { label: string; value: number; onChange: (v: number) => void; trailing?: string }) => {
  const id = useId();
  return (
    <GroupedRow label={label} htmlFor={id} labelWidth="wide">
      <div className="flex items-center gap-2">
        <CurrencyInput id={id} value={value} onChange={onChange} aria-label={label} className={cn(OVERLAY_ROW_INPUT_CLASS, 'tabular-nums')} />
        {trailing ? <span className="shrink-0 text-caption text-muted-foreground">{trailing}</span> : null}
      </div>
    </GroupedRow>
  );
};

export type PurchaseFormProps = {
  wallets: SimulationWallet[];
  draft: PurchaseDraft;
  onChange: (patch: Partial<PurchaseDraft>) => void;
  result: PurchaseSimulationResult | null;
  fieldError: { field: string; message: string } | null;
  /** Phone: the button that folds the form and shows the result. */
  onSeeImpact?: () => void;
};

export const PurchaseForm = ({ wallets, draft, onChange, result, fieldError, onSeeImpact }: PurchaseFormProps) => {
  const nameId = useId();
  const rateId = useId();
  const cards = wallets.filter((w) => w.isCard);
  const funding = wallets.filter((w) => !w.isCard);
  const selected = wallets.find((w) => w.id === draft.walletId) ?? null;
  const modes: { id: PurchaseMode; label: string; ariaLabel: string }[] = [
    { id: 'contado', label: C.modeContado, ariaLabel: C.modeContado },
    { id: 'msi', label: C.modeMsiShort, ariaLabel: C.modeMsi },
    { id: 'credito', label: C.modeCredito, ariaLabel: C.modeCredito },
  ];
  const shortBy = draft.mode === 'contado' && selected && !selected.isCard ? Math.max(0, draft.total - (selected.balance ?? 0)) : 0;
  const downValue = draft.down ?? Math.round(draft.total * 0.2);
  const isNew = draft.lender === 'new';

  return (
    <section aria-labelledby="sc-form-title" className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'flex flex-col gap-3.5 p-3 sm:p-4')}>
      <SectionHeader id="sc-form-title" icon={ShoppingBag} title={C.formTitle} subtitle={C.formSubtitle} />

      {draft.total <= 0 ? (
        <div>
          <p className="mb-1.5 px-1 eyebrow text-muted-foreground">{C.examples}</p>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((e) => (
              <button key={e.label} type="button" onClick={() => onChange(e.patch)} className={cn(CHIP, 'rounded-full text-xs')}>
                {e.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <GroupedRow label={C.name} htmlFor={nameId}>
          <input id={nameId} value={draft.name} onChange={(e) => onChange({ name: e.target.value })} placeholder={C.namePlaceholder} maxLength={120} className={OVERLAY_ROW_INPUT_CLASS} />
        </GroupedRow>
        <AmountRow label={C.total} value={draft.total || ''} onChange={(v) => onChange({ total: v })} ariaLabel="Precio total en pesos" />
        <div className="px-3 py-1.5">
          <DateStepper label={C.date} value={draft.date} onChange={(date) => onChange({ date })} />
        </div>
      </div>
      {fieldError?.field === 'total' || fieldError?.field === 'date' ? <OverlayWarning>{fieldError.message}</OverlayWarning> : null}

      <div>
        <p className="mb-1.5 px-1 text-xs font-medium text-muted-foreground">{C.how}</p>
        <SegmentedControl
          value={draft.mode}
          onValueChange={(mode) => onChange({ mode: mode as PurchaseMode, knownPayment: null })}
          ariaLabel={C.how}
          stretch
          frameClassName={cn(MONTHLY_LIQUID_PANEL_CLASS, 'flex w-full min-w-0 items-center p-1 sm:p-1.5')}
          wrapperClassName="min-w-0 flex-1"
          listClassName="w-full"
          triggerClassName="px-1.5 text-xs leading-tight sm:text-sm"
          options={modes.map((m) => ({ value: m.id, label: m.label, ariaLabel: m.ariaLabel }))}
        />
      </div>

      {draft.mode !== 'credito' ? (
        <WalletSelect
          label={draft.mode === 'msi' ? C.whichCard : C.payWith}
          wallets={draft.mode === 'msi' ? cards : [...cards, ...funding]}
          value={draft.walletId}
          onChange={(walletId) => onChange({ walletId })}
          need={draft.total}
        />
      ) : null}

      {draft.mode === 'msi' ? (
        <InCardTabs
          label={C.msiMonths}
          value={draft.months}
          options={MSI_MONTH_OPTIONS.map((m) => ({ value: m as number, label: String(m), ariaLabel: `${m} meses` }))}
          onChange={(months) => onChange({ months })}
        />
      ) : null}

      {draft.mode === 'credito' ? (
        <div className="flex flex-col gap-3">
          {cards.length > 0 ? (
            <InCardTabs
              label={C.lender}
              value={isNew ? 'new' : 'card'}
              options={[
                { value: 'new', label: C.lenderNewShort, ariaLabel: C.lenderNew },
                { value: 'card', label: C.lenderCard },
              ]}
              onChange={(v) => {
                const card = roomiestCard(wallets);
                if (v === 'new') onChange({ lender: 'new', creditMonths: 48, rate: 13.9 });
                else if (card) onChange({ lender: card.id, creditMonths: 12, rate: card.aprAnnualPct ?? 40 });
              }}
            />
          ) : null}
          {!isNew ? (
            <WalletSelect
              label={C.whichCard}
              wallets={cards}
              value={typeof draft.lender === 'number' ? draft.lender : null}
              onChange={(id) => onChange({ lender: id, rate: cards.find((c) => c.id === id)?.aprAnnualPct ?? draft.rate })}
              need={draft.total}
            />
          ) : null}
          <InCardTabs
            label={C.term}
            value={draft.creditMonths}
            options={(isNew ? NEW_CREDIT_TERMS : CARD_CREDIT_TERMS).map((m) => ({ value: m, label: `${m}m`, ariaLabel: `${m} meses` }))}
            onChange={(creditMonths) => onChange({ creditMonths })}
          />
          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            {draft.knownPayment == null ? (
              <GroupedRow label={C.rate} htmlFor={rateId} labelWidth="wide">
                <div className="flex items-center gap-2">
                  <CurrencyInput id={rateId} hideSymbol value={draft.rate} onChange={(rate) => onChange({ rate })} aria-label={C.rate} className={cn(OVERLAY_ROW_INPUT_CLASS, 'tabular-nums')} />
                  <span className="shrink-0 text-sm text-muted-foreground" aria-hidden>%</span>
                  <Button type="button" variant="outline" size="icon" className="size-11 shrink-0 rounded-xl" aria-label={C.rateDown} onClick={() => onChange({ rate: Math.max(0, Math.round((draft.rate - 0.5) * 10) / 10) })}>
                    <Minus className="size-4" aria-hidden />
                  </Button>
                  <Button type="button" variant="outline" size="icon" className="size-11 shrink-0 rounded-xl" aria-label={C.rateUp} onClick={() => onChange({ rate: Math.round((draft.rate + 0.5) * 10) / 10 })}>
                    <Plus className="size-4" aria-hidden />
                  </Button>
                </div>
              </GroupedRow>
            ) : (
              <MoneyRow label={C.monthlyPayment} value={draft.knownPayment} onChange={(knownPayment) => onChange({ knownPayment })} />
            )}
            {isNew ? (
              <>
                <MoneyRow label={C.down} value={downValue} onChange={(down) => onChange({ down })} trailing={draft.total > 0 ? `${Math.round((downValue / draft.total) * 100)}%` : undefined} />
                <MoneyRow label={C.extra} value={draft.extra} onChange={(extra) => onChange({ extra })} />
              </>
            ) : null}
          </div>
          {isNew && funding.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <WalletSelect label={C.downFrom} wallets={funding} value={draft.downWalletId} onChange={(downWalletId) => onChange({ downWalletId })} showInfo={false} />
              <WalletSelect label={C.payFrom} wallets={funding} value={draft.payWalletId} onChange={(payWalletId) => onChange({ payWalletId })} showInfo={false} />
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => onChange({ knownPayment: draft.knownPayment == null ? Math.round(result?.plan.regularPayment ?? 0) || 1000 : null })}
            className="min-h-11 self-start px-1 text-xs font-semibold text-primary-text underline underline-offset-4"
          >
            {draft.knownPayment == null ? C.knowPayment : C.useRate}
          </button>
        </div>
      ) : null}

      {shortBy > 0 && selected ? (
        <OverlayWarning>Tu saldo en {selected.name} es {formatMoney(selected.balance ?? 0)}: tendrías que pasarle {formatMoney(shortBy)} de otra billetera antes de pagar.</OverlayWarning>
      ) : null}
      {result?.plan.dataGaps.map((g) => (
        <OverlayWarning key={g.walletId}>A {g.walletName} le falta el día de corte o de pago. Mientras tanto suponemos corte el {g.assumedCutoffDay} y pago el {g.assumedDueDay}: las cuotas podrían caer en otra quincena.</OverlayWarning>
      ))}
      {fieldError && fieldError.field !== 'total' && fieldError.field !== 'date' ? <OverlayWarning>{fieldError.message}</OverlayWarning> : null}

      {onSeeImpact ? (
        <Button type="button" className="h-11 w-full rounded-xl md:hidden" onClick={onSeeImpact} disabled={!(draft.total > 0) || fieldError != null}>
          {C.seeImpact}
        </Button>
      ) : null}
      <p className="hidden px-1 text-caption text-muted-foreground md:block">{C.updatesLive}</p>
    </section>
  );
};
