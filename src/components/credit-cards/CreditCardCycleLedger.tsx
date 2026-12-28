'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileText,
  ListFilter,
  ReceiptText,
  SearchX,
} from 'lucide-react';
import { CategoryLabel } from '@/components/categories/CategoryLabel';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { Money } from '@/components/money';
import { RevealGroup, RevealItem } from '@/components/motion/reveal';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  buildCreditCardCycleLedger,
  filterCycleLedger,
  isInstallmentPurchase,
  searchCycleLedger,
  type CycleLedgerEntry,
  type CycleLedgerFilter,
} from '@/lib/finance/credit-card-cycle-ledger';
import { todayCalendarDate, yesterdayCalendarDate } from '@/lib/calendar-dates';
import { STATUS_SOFT_CLASS } from '@/lib/status-tone';
import { cn, formatDate } from '@/lib/utils';
import type {
  CreditCardStatementImportListItem,
  CreditCardStatementPurchaseItem,
  CreditCardPaymentListItem,
} from '@/types/catalog';

const getDateGroupLabel = (dateStr: string): string => {
  const day = dateStr.slice(0, 10);
  if (day === todayCalendarDate()) return 'Hoy';
  if (day === yesterdayCalendarDate()) return 'Ayer';
  return formatDate(day);
};

const groupByDate = <T extends { dateKey: string }>(items: T[]) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.dateKey.slice(0, 10);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return Array.from(groups.entries()).sort(([a], [b]) => b.localeCompare(a));
};

const getFortnightHref = (
  purchase: CreditCardStatementPurchaseItem,
  ownerQueryString: string,
) =>
  `/fortnight/${purchase.fortnight_year}/${String(purchase.fortnight_month).padStart(2, '0')}/${purchase.fortnight_period}${ownerQueryString}`;

const FILTER_OPTIONS: { value: CycleLedgerFilter; label: string }[] = [
  { value: 'all', label: 'Todos' },
  { value: 'purchases', label: 'Compras' },
  { value: 'payments', label: 'Pagos' },
  { value: 'msi', label: 'A meses' },
  { value: 'imports', label: 'Importaciones' },
];

/** Movements shown before "Ver N más". */
const VISIBLE_ROWS = 8;

const ROW_CLASS = 'flex w-full min-w-0 items-start gap-3 px-1 py-3 text-left';
const ROW_ACTION_CLASS =
  'rounded-lg transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

const RowBody = ({
  icon,
  iconClass,
  title,
  meta,
  amount,
}: {
  icon: ReactNode;
  iconClass: string;
  title: string;
  meta: ReactNode;
  amount: ReactNode;
}) => (
  <>
    <span
      className={cn(
        'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full [&_svg]:size-4',
        iconClass,
      )}
      aria-hidden
    >
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium" title={title}>
        {title}
      </span>
      <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {meta}
      </span>
    </span>
    {amount}
  </>
);

const LedgerRow = ({
  entry,
  ownerQueryString,
  onGoToCuotas,
}: {
  entry: CycleLedgerEntry;
  ownerQueryString: string;
  onGoToCuotas?: () => void;
}) => {
  if (entry.kind === 'purchase') {
    const { purchase } = entry;
    const msi = isInstallmentPurchase(purchase);
    const body = (
      <RowBody
        icon={<ArrowUpRight />}
        iconClass={STATUS_SOFT_CLASS.expense}
        title={purchase.description}
        meta={
          <>
            <CategoryLabel name={purchase.category} icon={purchase.categoryIcon} />
            {msi ? (
              <span className="whitespace-nowrap">
                Cuota {purchase.credit_installment_current} de{' '}
                {purchase.credit_installment_total}
              </span>
            ) : null}
          </>
        }
        amount={<Money value={-purchase.amount} size="row" />}
      />
    );
    if (msi && onGoToCuotas) {
      return (
        <button type="button" className={cn(ROW_CLASS, ROW_ACTION_CLASS)} onClick={onGoToCuotas}>
          {body}
          <span className="sr-only">Ver en Cuotas</span>
        </button>
      );
    }
    return (
      <Link
        href={getFortnightHref(purchase, ownerQueryString)}
        className={cn(ROW_CLASS, ROW_ACTION_CLASS)}
      >
        {body}
      </Link>
    );
  }

  if (entry.kind === 'payment') {
    const { payment } = entry;
    const external = payment.source_wallet_id == null;
    return (
      <div className={ROW_CLASS}>
        <RowBody
          icon={<ArrowDownLeft />}
          iconClass={STATUS_SOFT_CLASS.income}
          title={external ? 'Ya pagado' : `Pago desde ${payment.source_wallet_name}`}
          meta={
            <span className="min-w-0 truncate">
              {payment.note ?? (external ? 'Sin descontar una billetera' : 'Pago registrado')}
            </span>
          }
          amount={<Money value={payment.amount} size="row" tone="positive" />}
        />
      </div>
    );
  }

  const { importRecord } = entry;
  return (
    <div className={ROW_CLASS}>
      <RowBody
        icon={<FileText />}
        iconClass={STATUS_SOFT_CLASS.info}
        title="Importación de estado de cuenta"
        meta={
          <span className="min-w-0 truncate">
            {importRecord.expense_count} gasto{importRecord.expense_count === 1 ? '' : 's'} ·{' '}
            {importRecord.file_name ?? importRecord.provider}
          </span>
        }
        amount={
          importRecord.total_due != null ? (
            <Money value={importRecord.total_due} size="row" tone="neutral" />
          ) : null
        }
      />
    </div>
  );
};

type CreditCardCycleLedgerProps = {
  cycleStart: string;
  cycleEnd: string;
  statementEnd: string;
  cyclePurchases: CreditCardStatementPurchaseItem[];
  payments: CreditCardPaymentListItem[];
  imports: CreditCardStatementImportListItem[];
  ownerQueryString: string;
  onRegisterPurchase: () => void;
  onGoToCuotas?: () => void;
};

export const CreditCardCycleLedger = ({
  cycleStart,
  cycleEnd,
  statementEnd,
  cyclePurchases,
  payments,
  imports,
  ownerQueryString,
  onRegisterPurchase,
  onGoToCuotas,
}: CreditCardCycleLedgerProps) => {
  const [filter, setFilter] = useState<CycleLedgerFilter>('all');
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);

  const allEntries = useMemo(
    () =>
      buildCreditCardCycleLedger({
        cycleStart,
        cycleEnd,
        statementEnd,
        cyclePurchases,
        payments,
        imports,
      }),
    [cycleStart, cycleEnd, statementEnd, cyclePurchases, payments, imports],
  );

  const filtered = useMemo(
    () => searchCycleLedger(filterCycleLedger(allEntries, filter), query),
    [allEntries, filter, query],
  );
  const hiddenCount = Math.max(filtered.length - VISIBLE_ROWS, 0);
  const grouped = useMemo(
    () => groupByDate(showAll ? filtered : filtered.slice(0, VISIBLE_ROWS)),
    [filtered, showAll],
  );

  const activeFilterLabel =
    FILTER_OPTIONS.find((option) => option.value === filter)?.label ?? 'Todos';

  if (allEntries.length === 0) {
    return (
      <GlassCard aria-label="Movimientos del ciclo">
        <PageState
          kind="empty"
          inCard
          title="Sin movimientos en este ciclo"
          description="Registra compras o pagos para ver la actividad del periodo."
          action={{ label: 'Agregar compra', onClick: onRegisterPurchase }}
        />
      </GlassCard>
    );
  }

  return (
    <GlassCard
      icon={ReceiptText}
      title="Movimientos del ciclo"
      subtitle={
        <span role="status">
          {filtered.length === allEntries.length
            ? `${allEntries.length} movimiento${allEntries.length === 1 ? '' : 's'}`
            : `${filtered.length} de ${allEntries.length} movimientos`}
        </span>
      }
    >
      <div className="mb-4 flex items-center gap-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar…"
          className="h-11 min-w-0 flex-1 rounded-xl text-base md:h-9 md:text-sm"
          aria-label="Buscar movimientos del ciclo"
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className={cn(
                'h-11 shrink-0 gap-1.5 rounded-xl px-3 md:h-9',
                filter !== 'all' && 'border-primary/40 bg-primary/15 text-foreground',
              )}
              aria-label={`Filtrar movimientos. Ahora: ${activeFilterLabel}`}
            >
              <ListFilter className="size-4" aria-hidden />
              {filter === 'all' ? 'Filtros' : activeFilterLabel}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Tipo de movimiento</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={filter}
              onValueChange={(value) => setFilter(value as CycleLedgerFilter)}
            >
              {FILTER_OPTIONS.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value}>
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {filtered.length === 0 ? (
        <PageState
          kind="empty"
          icon={SearchX}
          inCard
          title="Ningún movimiento coincide"
          action={{
            label: 'Limpiar filtros',
            onClick: () => {
              setFilter('all');
              setQuery('');
            },
          }}
        />
      ) : (
        // Keyed on the filter, not the search, so typing does not replay it.
        <RevealGroup key={filter} className="space-y-4">
          {grouped.map(([dateKey, rows], groupIndex) => (
            <RevealItem key={dateKey} index={groupIndex}>
              <section aria-label={getDateGroupLabel(dateKey)}>
                <p className="px-1 eyebrow text-muted-foreground">{getDateGroupLabel(dateKey)}</p>
                <ul className="divide-y divide-border/40">
                  {rows.map((entry) => (
                    <li key={entry.id}>
                      <LedgerRow
                        entry={entry}
                        ownerQueryString={ownerQueryString}
                        onGoToCuotas={onGoToCuotas}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            </RevealItem>
          ))}
        </RevealGroup>
      )}

      {hiddenCount > 0 ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3 h-11 w-full rounded-xl"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Ver menos' : `Ver ${hiddenCount} más`}
        </Button>
      ) : null}
    </GlassCard>
  );
};
