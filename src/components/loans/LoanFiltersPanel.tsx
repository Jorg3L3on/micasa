'use client';

import { FilterChip } from '@/components/filter-chip';
import { DialogTabs } from '@/components/loans/dialogs/loan-dialog-kit';
import { plural } from '@/components/loans/loan-text';
import { OVERLAY_PRIMARY_BUTTON_CLASS } from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import type { LoanListItem, LoanPaymentSourceValue, LoanStatusValue } from '@/types/loans';

export type LoanFilters = {
  status: LoanStatusValue;
  source: 'ALL' | LoanPaymentSourceValue;
  /** Lender id, or null for all. */
  lenderId: number | null;
};

export const NO_LOAN_FILTERS: LoanFilters = { status: 'ACTIVE', source: 'ALL', lenderId: null };

const STATUS_LABEL: Record<LoanStatusValue, string> = {
  ACTIVE: 'Activos',
  PAUSED: 'Pausados',
  PAID_OFF: 'Liquidados',
  CANCELLED: 'Cancelados',
};

type LenderOption = { id: number; name: string };

/** Loans that pass the payment source and lender filters. Status is applied when grouping. */
export const filterLoans = (
  loans: readonly LoanListItem[],
  { source, lenderId }: LoanFilters,
): LoanListItem[] =>
  loans.filter(
    (loan) =>
      (source === 'ALL' || loan.paymentSource === source) &&
      (lenderId == null || loan.lenderId === lenderId),
  );

export const describeLoanFilters = (
  { status, source, lenderId }: LoanFilters,
  lenders: readonly LenderOption[],
): string[] =>
  [
    status === 'ACTIVE' ? '' : STATUS_LABEL[status],
    source === 'ALL' ? '' : source === 'WALLET' ? 'De billetera' : 'Por nómina',
    lenderId == null ? '' : (lenders.find((row) => row.id === lenderId)?.name ?? ''),
  ].filter(Boolean);

export const LoanFiltersPanel = ({
  filters,
  onChange,
  lenders,
  resultCount,
  onDone,
}: {
  filters: LoanFilters;
  onChange: (filters: LoanFilters) => void;
  lenders: readonly LenderOption[];
  resultCount: number;
  onDone: () => void;
}) => (
  <div className="flex flex-col gap-4">
    <div>
      <p className="eyebrow mb-2 text-muted-foreground">Estado</p>
      <DialogTabs
        value={filters.status}
        onChange={(status) => onChange({ ...filters, status })}
        ariaLabel="Estado de los préstamos"
        options={(Object.keys(STATUS_LABEL) as LoanStatusValue[]).map((value) => ({
          value,
          label: STATUS_LABEL[value],
        }))}
      />
    </div>
    <div>
      <p className="eyebrow mb-2 text-muted-foreground">Cómo se paga</p>
      <DialogTabs
        value={filters.source}
        onChange={(source) => onChange({ ...filters, source })}
        ariaLabel="Cómo se pagan los préstamos"
        options={[
          { value: 'ALL', label: 'Todos' },
          { value: 'WALLET', label: 'Billetera' },
          { value: 'PAYROLL_DEDUCTION', label: 'Nómina' },
        ]}
      />
    </div>
    <div>
      <p className="eyebrow mb-2 text-muted-foreground">Prestamista</p>
      <div role="group" aria-label="Prestamista" className="flex flex-wrap gap-2">
        <FilterChip
          selected={filters.lenderId == null}
          onClick={() => onChange({ ...filters, lenderId: null })}
        >
          Todos
        </FilterChip>
        {lenders.map((lender) => (
          <FilterChip
            key={lender.id}
            selected={filters.lenderId === lender.id}
            onClick={() => onChange({ ...filters, lenderId: lender.id })}
          >
            {lender.name}
          </FilterChip>
        ))}
      </div>
    </div>
    <Button type="button" className={OVERLAY_PRIMARY_BUTTON_CLASS} onClick={onDone}>
      {resultCount > 0
        ? `Ver ${plural(resultCount, 'prestamista', 'prestamistas')}`
        : 'Sin resultados'}
    </Button>
  </div>
);
