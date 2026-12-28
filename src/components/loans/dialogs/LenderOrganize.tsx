'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { ErrorBanner } from '@/components/error-banner';
import { CheckRow, RadioRow } from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { LenderLogo } from '@/components/loans/loan-look';
import { contractCountText } from '@/components/loans/loan-text';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { mergeLenders, splitLender } from '@/lib/api/lenders';
import { formatCurrency } from '@/lib/utils';
import type { LenderListItem } from '@/types/lenders';

const NEW_LENDER = 'new';

const owedTo = (lender: LenderListItem): number =>
  Math.round(
    lender.loans
      .filter((loan) => loan.status === 'ACTIVE')
      .reduce((sum, loan) => sum + loan.remainingAmount, 0) * 100,
  ) / 100;

const lenderDetail = (lender: LenderListItem): string => {
  const owed = owedTo(lender);
  return `${contractCountText(lender.loans.length)} · ${owed > 0 ? formatCurrency(owed) : 'sin deuda'}`;
};

const LenderRadio = ({
  lender,
  checked,
  onSelect,
}: {
  lender: LenderListItem;
  checked: boolean;
  onSelect: () => void;
}) => (
  <RadioRow
    name="loan-target-lender"
    checked={checked}
    onSelect={onSelect}
    title={lender.name}
    detail={lenderDetail(lender)}
    leading={<LenderLogo name={lender.name} providerIconKey={lender.providerIconKey} />}
  />
);

/** Joins a repeated lender into another one. */
export const LenderMergeForm = ({ lender }: { lender: LenderListItem }) => {
  const { lenders, context, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const [targetId, setTargetId] = useState<number | null>(null);
  const others = lenders.filter((row) => row.id !== lender.id);
  const target = others.find((row) => row.id === targetId);

  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        if (!target) return;
        void submit(async () => {
          await mergeLenders(lender.id, { targetLenderId: target.id }, context);
          await finish(`${lender.name} ahora está en ${target.name}`);
        });
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium">¿Con quién juntas {lender.name}?</legend>
        {others.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No tienes otro prestamista.</p>
        ) : (
          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            {others.map((row) => (
              <LenderRadio
                key={row.id}
                lender={row}
                checked={row.id === targetId}
                onSelect={() => setTargetId(row.id)}
              />
            ))}
          </div>
        )}
      </fieldset>
      {target ? (
        <OverlayHint>
          {target.name} se queda con{' '}
          {contractCountText(target.loans.length + lender.loans.length)} y{' '}
          {formatCurrency(owedTo(target) + owedTo(lender))}. {lender.name} desaparece de la lista.
        </OverlayHint>
      ) : null}
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !target}
      >
        {submitting ? 'Guardando…' : target ? `Juntar en ${target.name}` : 'Elige un prestamista'}
      </Button>
    </form>
  );
};

/** Moves some loans to another lender, or to a new one. */
export const LenderSplitForm = ({ lender }: { lender: LenderListItem }) => {
  const { lenders, context, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [target, setTarget] = useState<string>('');
  const [newName, setNewName] = useState('');
  const others = lenders.filter((row) => row.id !== lender.id);
  const takesAll = picked.size === lender.loans.length;
  const hasTarget = target === NEW_LENDER ? newName.trim() !== '' : target !== '';
  const ready = picked.size > 0 && !takesAll && hasTarget;
  const movedText = `${contractCountText(picked.size)} ${picked.size === 1 ? 'movido' : 'movidos'}`;

  return (
    <form
      className="flex flex-col gap-4"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        void submit(async () => {
          await splitLender(
            lender.id,
            {
              loanIds: [...picked],
              targetLenderId: target === NEW_LENDER ? null : Number(target),
              name: target === NEW_LENDER ? newName.trim() : null,
            },
            context,
          );
          await finish(movedText);
        });
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium">¿Qué sacas de {lender.name}?</legend>
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          {lender.loans.map((loan) => (
            <CheckRow
              key={loan.id}
              checked={picked.has(loan.id)}
              onChange={(checked) => {
                const next = new Set(picked);
                if (checked) next.add(loan.id);
                else next.delete(loan.id);
                setPicked(next);
              }}
              title={loan.name}
              detail={
                loan.remainingAmount > 0
                  ? `Faltan ${formatCurrency(loan.remainingAmount)}`
                  : 'Liquidado'
              }
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">¿A dónde van?</legend>
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <RadioRow
            name="loan-target-lender"
            checked={target === NEW_LENDER}
            onSelect={() => setTarget(NEW_LENDER)}
            title="Prestamista nuevo"
            detail="Escribe su nombre"
            leading={
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted">
                <Plus aria-hidden className="size-4" />
              </span>
            }
          />
          {target === NEW_LENDER ? (
            <GroupedRow label="Nombre" htmlFor="split-lender-name">
              <Input
                id="split-lender-name"
                value={newName}
                maxLength={120}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="Banco, tienda o persona"
                className={OVERLAY_ROW_INPUT_CLASS}
              />
            </GroupedRow>
          ) : null}
          {others.map((row) => (
            <LenderRadio
              key={row.id}
              lender={row}
              checked={target === String(row.id)}
              onSelect={() => setTarget(String(row.id))}
            />
          ))}
        </div>
      </fieldset>
      {takesAll ? <ErrorBanner>Deja al menos un contrato en {lender.name}.</ErrorBanner> : null}
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !ready}
      >
        {submitting
          ? 'Guardando…'
          : picked.size === 0
            ? 'Elige qué contratos mover'
            : `Mover ${contractCountText(picked.size)}`}
      </Button>
    </form>
  );
};
