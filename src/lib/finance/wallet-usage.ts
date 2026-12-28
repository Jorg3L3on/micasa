import prisma from '@/lib/prisma';

const select = { id: true } as const;

/**
 * Every record that points at a wallet, by the name the user reads. Deleting
 * the wallet would detach it (SET NULL), delete it (CASCADE) or leave its id
 * pointing nowhere (budget adjustments have no foreign key), so each one
 * blocks. `wallet-delete.db.test.ts` fails when the schema gains a wallet
 * column that is missing here. The one column left out on purpose is
 * BudgetPeriodSnapshotAllocation.wallet_id: closed periods keep `wallet_name`.
 */
const WALLET_USAGE = {
  expense: {
    label: 'gastos',
    find: (id: number) => prisma.expense.findFirst({ where: { wallet_id: id }, select }),
  },
  expenseTemplate: {
    label: 'gastos programados',
    find: (id: number) => prisma.expenseTemplate.findFirst({ where: { wallet_id: id }, select }),
  },
  income: {
    label: 'ingresos',
    find: (id: number) => prisma.income.findFirst({ where: { wallet_id: id }, select }),
  },
  incomeTemplate: {
    label: 'ingresos programados',
    find: (id: number) => prisma.incomeTemplate.findFirst({ where: { wallet_id: id }, select }),
  },
  walletTransfer: {
    label: 'transferencias',
    find: (id: number) =>
      prisma.walletTransfer.findFirst({
        where: { OR: [{ from_wallet_id: id }, { to_wallet_id: id }] },
        select,
      }),
  },
  creditCardPayment: {
    label: 'pagos de tarjeta',
    find: (id: number) =>
      prisma.creditCardPayment.findFirst({
        where: { OR: [{ credit_card_wallet_id: id }, { source_wallet_id: id }] },
        select,
      }),
  },
  loan: {
    label: 'préstamos',
    find: (id: number) =>
      prisma.loan.findFirst({
        where: { OR: [{ source_wallet_id: id }, { linked_wallet_id: id }] },
        select,
      }),
  },
  loanPayment: {
    label: 'pagos de préstamo',
    find: (id: number) => prisma.loanPayment.findFirst({ where: { source_wallet_id: id }, select }),
  },
  lenderPayment: {
    label: 'abonos a prestamistas',
    find: (id: number) =>
      prisma.lenderPayment.findFirst({ where: { source_wallet_id: id }, select }),
  },
  budgetAllocation: {
    label: 'presupuestos',
    find: (id: number) => prisma.budgetAllocation.findFirst({ where: { wallet_id: id }, select }),
  },
  budgetFortnightAdjustmentAllocation: {
    label: 'ajustes de presupuesto',
    find: (id: number) =>
      prisma.budgetFortnightAdjustmentAllocation.findFirst({ where: { wallet_id: id }, select }),
  },
  creditCardStatementImport: {
    label: 'estados de cuenta importados',
    find: (id: number) =>
      prisma.creditCardStatementImport.findFirst({ where: { wallet_id: id }, select }),
  },
  creditCardPaymentPlan: {
    label: 'planes de pago de tarjeta',
    find: (id: number) =>
      prisma.creditCardPaymentPlan.findFirst({ where: { credit_card_wallet_id: id }, select }),
  },
  creditCardScheduledPayment: {
    label: 'pagos programados de tarjeta',
    find: (id: number) =>
      prisma.creditCardScheduledPayment.findFirst({ where: { credit_card_wallet_id: id }, select }),
  },
  creditCardInstallmentPlan: {
    label: 'compras a meses',
    find: (id: number) =>
      prisma.creditCardInstallmentPlan.findFirst({ where: { credit_card_wallet_id: id }, select }),
  },
};

export type WalletUsageKind = keyof typeof WALLET_USAGE;

/** Names of what still uses the wallet, in a fixed order; empty when nothing does. */
export async function findWalletUsage(
  walletId: number,
  { ignore = [] }: { ignore?: readonly WalletUsageKind[] } = {},
): Promise<string[]> {
  const kinds = (Object.keys(WALLET_USAGE) as WalletUsageKind[]).filter(
    (kind) => !ignore.includes(kind),
  );
  const labels = await Promise.all(
    kinds.map(async (kind) =>
      (await WALLET_USAGE[kind].find(walletId)) ? WALLET_USAGE[kind].label : null,
    ),
  );
  return labels.filter((label) => label !== null);
}

export const walletInUseMessage = (subject: string, usage: string[]): string =>
  `${subject} no puede eliminarse porque tiene ${new Intl.ListFormat('es-MX').format(usage)}. Desactívala desde Editar si ya no la usas.`;
