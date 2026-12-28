'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Pencil,
  SearchX,
} from 'lucide-react';
import { CategoryLabel } from '@/components/categories/CategoryLabel';
import { FilterChip } from '@/components/filter-chip';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { RevealGroup, RevealItem } from '@/components/motion/reveal';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Money } from '@/components/money';
import { STATUS_SOFT_CLASS } from '@/lib/status-tone';
import { cn, formatDate } from '@/lib/utils';
import type { WalletMovement } from '@/types/wallet-movements';

type KindFilter = 'all' | 'income' | 'expense';
type SortField = 'date' | 'amount' | 'description' | 'category';
type SortDir = 'asc' | 'desc';

const sortMovements = (
  items: WalletMovement[],
  field: SortField,
  dir: SortDir,
  query: string,
  kindFilter: KindFilter,
): WalletMovement[] => {
  const q = query.trim().toLowerCase();
  let rows =
    kindFilter === 'all'
      ? [...items]
      : kindFilter === 'expense'
        ? items.filter(
            (i) =>
              i.kind === 'expense' ||
              i.kind === 'wallet_transfer_fee' ||
              ((i.kind === 'card_payment' || i.kind === 'wallet_transfer') &&
                i.direction === 'out'),
          )
        : items.filter(
            (i) =>
              i.kind === 'income' ||
              ((i.kind === 'card_payment' || i.kind === 'wallet_transfer') &&
                i.direction === 'in'),
          );
  if (q) {
    rows = rows.filter(
      (i) =>
        i.description.toLowerCase().includes(q) ||
        (i.category?.toLowerCase().includes(q) ?? false),
    );
  }
  const m = dir === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    if (field === 'amount') return m * (a.amount - b.amount);
    if (field === 'description') {
      return m * a.description.localeCompare(b.description, 'es');
    }
    if (field === 'category') {
      return m * (a.category ?? '').localeCompare(b.category ?? '', 'es');
    }
    if (a.date !== b.date) return m * a.date.localeCompare(b.date);
    return m * (a.id - b.id);
  });
  return rows;
};

/** Day groups, newest or oldest first as the sort asks. */
const groupByDate = (items: WalletMovement[], dir: SortDir) => {
  const map = new Map<string, WalletMovement[]>();
  for (const item of items) {
    const list = map.get(item.date) ?? [];
    list.push(item);
    map.set(item.date, list);
  }
  return Array.from(map.entries()).sort(([a], [b]) =>
    dir === 'desc' ? b.localeCompare(a) : a.localeCompare(b),
  );
};

const SORT_LABELS: Record<SortField, string> = {
  date: 'Fecha',
  amount: 'Monto',
  description: 'Concepto',
  category: 'Categoría',
};

const kindLabel = ({ kind, direction }: WalletMovement): string => {
  if (kind === 'card_payment') return 'Pago de tarjeta';
  if (kind === 'wallet_transfer') return 'Transferencia';
  if (kind === 'wallet_transfer_fee') return 'Comisión';
  return direction === 'in' ? 'Ingreso' : 'Egreso';
};

const MovementRow = ({
  movement: m,
  ownerQueryString,
  showDate,
  onEditIncome,
}: {
  movement: WalletMovement;
  ownerQueryString: string;
  /** The row says its own day when the list is not grouped by date. */
  showDate: boolean;
  onEditIncome?: (incomeId: number) => void;
}) => {
  const isIn = m.direction === 'in';
  const kind = kindLabel(m);
  const fortnightLink =
    m.fortnightYear != null && m.fortnightMonth != null && m.fortnightPeriod
      ? `/fortnight/${m.fortnightYear}/${String(m.fortnightMonth).padStart(2, '0')}/${m.fortnightPeriod}${ownerQueryString}`
      : null;
  const meta = [m.category === kind ? null : kind, showDate ? formatDate(m.date) : null].filter(
    (part): part is string => part != null,
  );

  return (
    <li className="flex items-start gap-3 px-1 py-3">
      <span
        className={cn(
          'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full',
          STATUS_SOFT_CLASS[isIn ? 'income' : 'expense'],
        )}
        aria-hidden
      >
        {isIn ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={m.description}>
          {m.description}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {m.category ? <CategoryLabel name={m.category} icon={m.categoryIcon} /> : null}
          {meta.map((part, index) => (
            <span key={part}>
              {m.category || index > 0 ? '· ' : ''}
              {part}
            </span>
          ))}
        </p>
        {fortnightLink ? (
          <Link
            href={fortnightLink}
            // The pseudo-element makes the small link a 44px target.
            className="relative mt-1 inline-block rounded-sm text-xs font-medium text-primary-text underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-3.5 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            Ver en quincena
          </Link>
        ) : null}
      </div>
      <Money value={isIn ? m.amount : -m.amount} size="row" className="font-bold" />
      {m.kind === 'income' && onEditIncome ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-my-2.5 -mr-1 size-11 shrink-0 text-muted-foreground hover:text-foreground sm:-my-1 sm:size-8"
          onClick={() => onEditIncome(m.id)}
          aria-label={`Modificar ${m.description}`}
        >
          <Pencil className="size-3.5" aria-hidden />
        </Button>
      ) : null}
    </li>
  );
};

type WalletMovementsFeedProps = {
  movements: WalletMovement[];
  ownerQueryString: string;
  onAddTransaction?: () => void;
  addTransactionLabel?: string;
  canRegister?: boolean;
  /** Opens the edit form of one income, which also deletes it. */
  onEditIncome?: (incomeId: number) => void;
};

export const WalletMovementsFeed = ({
  movements,
  ownerQueryString,
  onAddTransaction,
  addTransactionLabel = 'Agregar movimiento',
  canRegister = false,
  onEditIncome,
}: WalletMovementsFeedProps) => {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [field, setField] = useState<SortField>('date');
  const [dir, setDir] = useState<SortDir>('desc');

  const filtered = useMemo(
    () => sortMovements(movements, field, dir, query, kindFilter),
    [movements, field, dir, query, kindFilter],
  );
  /** Days only make sense when sorting by date; any other sort is one flat list. */
  const grouped = useMemo(
    () => (field === 'date' ? groupByDate(filtered, dir) : null),
    [filtered, field, dir],
  );

  const filterOptions: { value: KindFilter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'income', label: 'Ingresos' },
    { value: 'expense', label: 'Egresos' },
  ];

  const handleSortClick = (next: SortField) => {
    if (field === next) {
      setDir((d) => (d === 'desc' ? 'asc' : 'desc'));
      return;
    }
    setField(next);
    setDir(next === 'date' || next === 'amount' ? 'desc' : 'asc');
  };

  const clearFilters = () => {
    setQuery('');
    setKindFilter('all');
  };

  if (movements.length === 0) {
    return (
      <GlassCard aria-label="Movimientos" className="lg:h-full">
        <PageState
          kind="empty"
          inCard
          title="Sin movimientos en este periodo"
          description="Registra un ingreso o un gasto para verlos aquí."
          action={
            canRegister && onAddTransaction
              ? { label: addTransactionLabel, onClick: onAddTransaction }
              : undefined
          }
        />
      </GlassCard>
    );
  }

  const SortArrow = dir === 'desc' ? ArrowDown : ArrowUp;

  return (
    <GlassCard aria-label="Movimientos" className="flex flex-col gap-4 lg:h-full">
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por descripción o categoría…"
          className="h-11 min-w-0 rounded-xl text-base md:h-9 md:flex-1 md:text-sm"
          aria-label="Buscar movimientos"
        />
        <div className="flex min-w-0 items-center justify-between gap-1.5">
          <div
            className="flex min-w-0 items-center gap-1.5"
            role="group"
            aria-label="Filtrar por tipo"
          >
            {filterOptions.map(({ value, label }) => (
              <FilterChip
                key={value}
                selected={kindFilter === value}
                onClick={() => setKindFilter(value)}
                className="px-2.5 sm:px-3"
              >
                {label}
              </FilterChip>
            ))}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                className="h-11 min-w-11 shrink-0 gap-1 px-2 text-xs text-muted-foreground sm:h-9"
                aria-label={`Ordenar movimientos. Ahora: ${SORT_LABELS[field]}, ${dir === 'desc' ? 'descendente' : 'ascendente'}`}
              >
                <span className="max-sm:hidden">Ordenar: {SORT_LABELS[field]}</span>
                <SortArrow className="size-4 sm:size-3" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={field}
                onValueChange={(value) => handleSortClick(value as SortField)}
              >
                {(Object.keys(SORT_LABELS) as SortField[]).map((key) => (
                  <DropdownMenuRadioItem key={key} value={key}>
                    {SORT_LABELS[key]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {filtered.length === 0 ? (
        <PageState
          kind="empty"
          icon={SearchX}
          inCard
          title="Ningún movimiento coincide"
          action={{ label: 'Limpiar filtros', onClick: clearFilters }}
        />
      ) : (
        <div
          tabIndex={0}
          role="group"
          aria-label="Lista de movimientos"
          className="outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-1"
        >
          {/* Keyed on the filter and sort, not the search, so typing does not replay it. */}
          <RevealGroup key={`${kindFilter}-${field}-${dir}`} className="space-y-4">
            {grouped ? (
              grouped.map(([date, rows], groupIndex) => (
                <RevealItem key={date} index={groupIndex}>
                  <section aria-label={`Movimientos del ${formatDate(date)}`}>
                    <p className="px-1 eyebrow text-muted-foreground">{formatDate(date)}</p>
                    <ul className="divide-y divide-border/40">
                      {rows.map((m) => (
                        <MovementRow
                          key={`${m.kind}-${m.id}`}
                          movement={m}
                          ownerQueryString={ownerQueryString}
                          showDate={false}
                          onEditIncome={onEditIncome}
                        />
                      ))}
                    </ul>
                  </section>
                </RevealItem>
              ))
            ) : (
              <RevealItem>
                <ul className="divide-y divide-border/40">
                  {filtered.map((m) => (
                    <MovementRow
                      key={`${m.kind}-${m.id}`}
                      movement={m}
                      ownerQueryString={ownerQueryString}
                      showDate
                      onEditIncome={onEditIncome}
                    />
                  ))}
                </ul>
              </RevealItem>
            )}
          </RevealGroup>
        </div>
      )}
    </GlassCard>
  );
};
