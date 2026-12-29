import { formatCurrency } from '@/lib/utils';

/** A purchase a meses already on the card, written as an expense or as a plan. */
export type CardInstallment = {
  name: string;
  monthlyAmount: number;
  totalInstallments: number;
};

/** Cents of difference the bank may add to a cuota. */
const SAME_AMOUNT_TOLERANCE = 1;

/**
 * A purchase that may be the one being written: same number of cuotas and same
 * monthly amount. The two records have no link and their names often differ, so
 * this only warns; nothing is hidden or deleted because of it.
 */
export const findLookalikeInstallment = <T extends CardInstallment>(
  entry: Pick<CardInstallment, 'monthlyAmount' | 'totalInstallments'>,
  existing: readonly T[],
): T | null =>
  entry.monthlyAmount > 0
    ? (existing.find(
        (item) =>
          item.totalInstallments === entry.totalInstallments &&
          Math.abs(item.monthlyAmount - entry.monthlyAmount) <= SAME_AMOUNT_TOLERANCE,
      ) ?? null)
    : null;

export const lookalikeInstallmentMessage = (
  match: CardInstallment,
  kind: 'plan' | 'purchase',
): string =>
  `Ya hay ${kind === 'plan' ? 'un plan' : 'una compra'} de ${match.totalInstallments} meses de ${formatCurrency(match.monthlyAmount)}: ${match.name}. Si es la misma compra, no la agregues: contaría doble.`;

/** For Claude, after saving: it asks the user and deletes one if they are the same. */
export const lookalikeInstallmentWarning = (
  match: CardInstallment,
  kind: 'plan' | 'purchase',
): string =>
  `Ya había ${kind === 'plan' ? 'un plan' : 'una compra'} de ${match.totalInstallments} meses de ${formatCurrency(match.monthlyAmount)}: ${match.name}. Pregunta al usuario si es la misma compra: si lo es, está contando doble y sobra uno de los dos registros.`;
