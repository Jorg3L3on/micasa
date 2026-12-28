'use client';

import { useState } from 'react';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { ErrorBanner } from '@/components/error-banner';
import {
  DayBadge,
  DialogIdentity,
  DialogTabs,
  FactRow,
} from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import {
  CARD_BUTTON_CLASS,
  CARD_DIVIDER_CLASS,
  EyebrowDot,
  MONEY_CLASS,
  ROW_BUTTON_CLASS,
} from '@/components/loans/loan-look';
import { plural } from '@/components/loans/loan-text';
import { PANEL_INSET_CLASS } from '@/components/monthly/monthly-panel-shell';
import {
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { updateLoan } from '@/lib/api/loans';
import { formatMonthYear } from '@/lib/calendar-dates';
import {
  daysBetweenYmd,
  getLoanEndYmd,
  progressPct,
} from '@/lib/finance/loan-list-summary';
import { estimateLoanPayoff, getLoanInterest } from '@/lib/finance/loan-payoff-estimate';
import { getScheduledPayments, isPayrollLoan } from '@/lib/finance/loans-overview';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';
import { cn, formatCurrency } from '@/lib/utils';
import type { LoanListItem, LoanPaymentListItem, LoanStatusValue } from '@/types/loans';

const EVERY: Record<LoanListItem['frequency'], string> = {
  WEEKLY: 'cada semana',
  FORTNIGHTLY: 'cada quincena',
  MONTHLY: 'cada mes',
};

const STATUS_NOTE: Record<LoanStatusValue, string> = {
  ACTIVE: '',
  PAUSED: ' · en pausa',
  CANCELLED: ' · cancelado',
  PAID_OFF: ' · liquidado',
};

type CalendarView = 'SCHEDULED' | 'PAID' | 'SKIPPED';

const EMPTY_TEXT: Record<CalendarView, string> = {
  SCHEDULED: 'No te falta ninguna cuota.',
  PAID: 'Aún no pagas ninguna cuota.',
  SKIPPED: 'No has omitido ninguna cuota.',
};

const FIRST_ROWS = 6;

const MENU_ITEM_CLASS = 'min-h-11 rounded-lg px-3 sm:min-h-9';

/** "…" of the loan, in the dialog header. */
export const LoanMenu = ({ loan }: { loan: LoanListItem }) => {
  const { go } = useLoanDialogs();
  const active = loan.status === 'ACTIVE';
  const confirm = (action: 'pause' | 'cancel' | 'delete') => () =>
    go({ kind: 'confirm', action, loanId: loan.id });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label={`Más acciones de ${loan.name}`}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52 rounded-xl p-1.5">
        {active && loan.lenderId != null ? (
          <DropdownMenuItem
            className={MENU_ITEM_CLASS}
            onSelect={() => go({ kind: 'payoff', lenderId: loan.lenderId!, loanId: loan.id })}
          >
            Liquidar
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          className={MENU_ITEM_CLASS}
          onSelect={() => go({ kind: 'edit', loanId: loan.id })}
        >
          Editar
        </DropdownMenuItem>
        <DropdownMenuItem
          className={MENU_ITEM_CLASS}
          onSelect={() => go({ kind: 'history', lenderId: loan.lenderId, loanId: loan.id })}
        >
          Historial
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {active ? (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={confirm('pause')}>
            Pausar
          </DropdownMenuItem>
        ) : null}
        {active || loan.status === 'PAUSED' ? (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={confirm('cancel')}>
            Cancelar préstamo
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          variant="destructive"
          className={MENU_ITEM_CLASS}
          onSelect={confirm('delete')}
        >
          Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const paymentNote = (
  payment: LoanPaymentListItem,
  nextId: number | undefined,
  todayYmd: string,
): { text: string; late: boolean } => {
  if (payment.status === 'PAID') return { text: 'Pagada', late: false };
  if (payment.status === 'SKIPPED') return { text: 'Omitida, sigue pendiente', late: false };
  const days = daysBetweenYmd(todayYmd, payment.dueDate);
  if (days < 0) return { text: `Venció hace ${plural(-days, 'día', 'días')}`, late: true };
  if (payment.id !== nextId) return { text: 'Programada', late: false };
  return { text: days === 0 ? 'Hoy' : `En ${plural(days, 'día', 'días')}`, late: false };
};

const PaymentCalendar = ({ loan }: { loan: LoanListItem }) => {
  const { go, todayYmd } = useLoanDialogs();
  const [view, setView] = useState<CalendarView>(
    loan.status === 'PAID_OFF' ? 'PAID' : 'SCHEDULED',
  );
  const [showAll, setShowAll] = useState(false);
  const all = loan.payments ?? [];
  const rowsOf = (status: CalendarView) => all.filter((row) => row.status === status);
  const scheduled = getScheduledPayments(loan);
  const nextId = scheduled.find((row) => row.dueDate >= todayYmd)?.id;
  const rows =
    view === 'SCHEDULED'
      ? scheduled
      : rowsOf(view).sort((a, b) =>
          view === 'PAID'
            ? b.dueDate.localeCompare(a.dueDate) || b.sequence - a.sequence
            : a.dueDate.localeCompare(b.dueDate),
        );
  // Hiding one or two rows is not worth a button.
  const hidden = showAll || rows.length < FIRST_ROWS + 2 ? 0 : rows.length - FIRST_ROWS;
  const tab = (value: CalendarView, label: string, count: number) => ({
    value,
    ariaLabel: `${label}, ${count}`,
    label: (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        {label}
        <span
          aria-hidden
          className={cn(
            'min-w-4 rounded-full px-1 text-center text-caption leading-4 font-semibold tabular-nums',
            view === value ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground',
          )}
        >
          {count}
        </span>
      </span>
    ),
  });

  return (
    <section aria-label="Calendario de pagos">
      <h3 className="mb-2 px-0.5 text-sm font-medium">Calendario de pagos</h3>
      <DialogTabs
        value={view}
        onChange={(next) => {
          setView(next);
          setShowAll(false);
        }}
        ariaLabel="Cuotas por estado"
        options={[
          tab('SCHEDULED', 'Por pagar', scheduled.length),
          tab('PAID', 'Pagadas', rowsOf('PAID').length),
          tab('SKIPPED', 'Omitidas', rowsOf('SKIPPED').length),
        ]}
      />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{EMPTY_TEXT[view]}</p>
      ) : (
        <ul className="mt-1">
          {rows.slice(0, rows.length - hidden).map((row) => {
            const note = paymentNote(row, nextId, todayYmd);
            return (
              <li
                key={row.id}
                className={cn('border-t first:border-t-0', CARD_DIVIDER_CLASS)}
              >
                <button
                  type="button"
                  onClick={() => go({ kind: 'installment', loanId: loan.id, paymentId: row.id })}
                  className={cn(
                    ROW_BUTTON_CLASS,
                    'flex min-h-14 items-center gap-3 rounded-md py-2',
                  )}
                >
                  <DayBadge ymd={row.dueDate} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium tabular-nums">
                      Cuota {row.sequence} de {loan.paymentCount}
                    </span>
                    <span
                      className={cn(
                        'mt-0.5 block text-xs tabular-nums',
                        note.late ? 'text-destructive' : 'text-muted-foreground',
                        row.status === 'PAID' && 'text-status-success',
                      )}
                    >
                      {note.text}
                    </span>
                  </span>
                  <span className={cn('shrink-0 text-sm font-semibold', MONEY_CLASS)}>
                    {formatCurrency(row.amount)}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className={cn(CARD_BUTTON_CLASS, 'mt-2 w-full rounded-xl')}
        >
          Ver las otras {hidden}
        </button>
      ) : null}
    </section>
  );
};

export const LoanDetail = ({ loan }: { loan: LoanListItem }) => {
  const { lenders, go, context, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const lender = lenders.find((row) => row.id === loan.lenderId);
  const payroll = isPayrollLoan(loan);
  const active = loan.status === 'ACTIVE';
  const next = getScheduledPayments(loan)[0];
  const estimate = estimateLoanPayoff(loan);
  const interest = getLoanInterest(loan);
  const paidOff = loan.status === 'PAID_OFF';
  const pct = paidOff ? 100 : progressPct(loan.paidAmount, loan.totalPayable);
  const endYmd = getLoanEndYmd(loan);

  const handleResume = () =>
    submit(async () => {
      await updateLoan(loan.id, { status: 'ACTIVE' }, context);
      await finish(`${loan.name} vuelve a contar`);
    });

  return (
    <div className="flex flex-col gap-3">
      <DialogIdentity
        name={loan.name}
        subtitle={`${loan.lender}${payroll ? ' · por nómina' : ''}${STATUS_NOTE[loan.status]}`}
        lenderName={loan.lender}
        providerIconKey={lender?.providerIconKey ?? null}
      />
      <div className={cn(PANEL_INSET_CLASS, 'px-3.5 py-3')}>
        <EyebrowDot color={paidOff ? AURA_TONE_HEX.emerald : AURA_TONE_HEX.blue}>
          {paidOff ? 'Liquidado' : 'Te falta pagar'}
        </EyebrowDot>
        <p className={cn('mt-1 text-[1.75rem] leading-tight font-bold', MONEY_CLASS)}>
          {formatCurrency(paidOff ? loan.paidAmount : loan.remainingAmount)}
        </p>
        <div
          role="progressbar"
          aria-label="Avance del préstamo"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted dark:bg-white/[0.08]"
        >
          <span
            className="block h-full rounded-full"
            style={{
              width: `${pct}%`,
              backgroundImage: `linear-gradient(90deg, ${AURA_TONE_HEX.primary}, ${AURA_TONE_HEX.violet})`,
            }}
          />
        </div>
        <p className="mt-2 flex justify-between gap-3 text-xs text-muted-foreground tabular-nums">
          <span>Pagaste {formatCurrency(loan.paidAmount)}</span>
          {paidOff ? null : <span>de {formatCurrency(loan.totalPayable)}</span>}
        </p>
      </div>

      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      {active && next ? (
        <Button
          type="button"
          className={cn(OVERLAY_PRIMARY_BUTTON_CLASS, 'tabular-nums')}
          onClick={() => go({ kind: 'installment', loanId: loan.id, paymentId: next.id })}
        >
          {payroll ? 'Registrar descuento de' : 'Pagar'} {formatCurrency(next.amount)}
        </Button>
      ) : null}
      {active && lender && loan.remainingAmount > 0 ? (
        <button
          type="button"
          onClick={() => go({ kind: 'payoff', lenderId: lender.id, loanId: loan.id })}
          className={cn(CARD_BUTTON_CLASS, 'w-full justify-start rounded-xl')}
        >
          <span className="flex-1 text-left">Liquidar hoy</span>
          {estimate.savings > 1 ? (
            <span className="text-xs text-status-success tabular-nums">
              Ahorras cerca de {formatCurrency(estimate.savings)}
            </span>
          ) : null}
          <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
        </button>
      ) : null}
      {loan.status === 'PAUSED' ? (
        <Button
          type="button"
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
          disabled={submitting}
          onClick={() => void handleResume()}
        >
          {submitting ? 'Guardando…' : 'Reanudar préstamo'}
        </Button>
      ) : null}

      <dl className={OVERLAY_GROUPED_CARD_CLASS}>
        <FactRow label="Cuota">
          {formatCurrency(loan.paymentAmount)}{' '}
          <span className="font-normal text-muted-foreground">{EVERY[loan.frequency]}</span>
        </FactRow>
        <FactRow label="Te prestaron">{formatCurrency(loan.principalAmount)}</FactRow>
        <FactRow label="Intereses">
          {interest > 0 ? formatCurrency(interest) : 'Ninguno registrado'}
        </FactRow>
        {endYmd && !paidOff ? (
          <FactRow label="Termina">{formatMonthYear(endYmd)}</FactRow>
        ) : null}
        {loan.notes ? (
          <FactRow label="Notas">
            <span className="font-normal break-words whitespace-pre-line">{loan.notes}</span>
          </FactRow>
        ) : null}
      </dl>

      <PaymentCalendar loan={loan} />
    </div>
  );
};
