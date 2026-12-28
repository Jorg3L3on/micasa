import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import prisma from '@/lib/prisma'
import { deleteCreditCardForOwner } from '@/lib/finance/credit-card.service'
import { deleteWalletIfUnusedForOwner } from '@/lib/finance/wallet.service'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * Deleting a wallet against real rows: one case per column that points at
 * Wallet. A refusal must leave the record, its wallet and every balance alone.
 */

const DAY = new Date('2030-01-10T12:00:00Z')

type Owner = { user_id: number; house_id: null }
type Ctx = {
  owner: Owner
  walletId: number
  otherId: number
  categoryId: number
  fortnightId: number
  budgetId: number
  lenderId: number
}
type Case = { label: string; create: (c: Ctx) => Promise<unknown> }

let ctx: Ctx

const asActor = <T>(fn: () => Promise<T>) =>
  runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

const createLoan = (
  c: Ctx,
  wallets: { source_wallet_id?: number; linked_wallet_id?: number },
  paymentWalletId: number | null = null,
) =>
  prisma.loan.create({
    data: {
      ...c.owner,
      ...wallets,
      name: 'Refrigerador',
      lender: 'Mercado Libre',
      type: 'PERSONAL',
      principal_amount: '100',
      payment_amount: '100',
      payment_count: 1,
      frequency: 'MONTHLY',
      start_date: DAY,
      payment_source: 'WALLET',
      payments: {
        create: [{ sequence: 1, due_date: DAY, amount: '100', source_wallet_id: paymentWalletId }],
      },
    },
  })

/** Keyed `Table.column`, as Postgres names them. */
const CASES: Record<string, Case> = {
  'Expense.wallet_id': {
    label: 'gastos',
    create: (c) =>
      prisma.expense.create({
        data: { ...c.owner, description: 'Súper', amount: '10', fortnight_id: c.fortnightId, wallet_id: c.walletId },
      }),
  },
  'ExpenseTemplate.wallet_id': {
    label: 'gastos programados',
    create: (c) => prisma.expenseTemplate.create({ data: { ...c.owner, name: 'Renta', wallet_id: c.walletId } }),
  },
  'Income.wallet_id': {
    label: 'ingresos',
    create: (c) =>
      prisma.income.create({
        data: { ...c.owner, amount: '10', received_at: DAY, fortnight_id: c.fortnightId, wallet_id: c.walletId },
      }),
  },
  'IncomeTemplate.wallet_id': {
    label: 'ingresos programados',
    create: (c) => prisma.incomeTemplate.create({ data: { ...c.owner, name: 'Nómina', wallet_id: c.walletId } }),
  },
  'WalletTransfer.from_wallet_id': {
    label: 'transferencias',
    create: (c) =>
      prisma.walletTransfer.create({
        data: { ...c.owner, amount: '10', from_wallet_id: c.walletId, to_wallet_id: c.otherId, transferred_at: DAY },
      }),
  },
  'WalletTransfer.to_wallet_id': {
    label: 'transferencias',
    create: (c) =>
      prisma.walletTransfer.create({
        data: { ...c.owner, amount: '10', from_wallet_id: c.otherId, to_wallet_id: c.walletId, transferred_at: DAY },
      }),
  },
  'CreditCardPayment.credit_card_wallet_id': {
    label: 'pagos de tarjeta',
    create: (c) =>
      prisma.creditCardPayment.create({
        data: { ...c.owner, amount: '10', paid_at: DAY, credit_card_wallet_id: c.walletId },
      }),
  },
  'CreditCardPayment.source_wallet_id': {
    label: 'pagos de tarjeta',
    create: (c) =>
      prisma.creditCardPayment.create({
        data: {
          ...c.owner, amount: '10', paid_at: DAY, credit_card_wallet_id: c.otherId, source_wallet_id: c.walletId,
        },
      }),
  },
  'Loan.source_wallet_id': {
    label: 'préstamos',
    create: (c) => createLoan(c, { source_wallet_id: c.walletId }),
  },
  'Loan.linked_wallet_id': {
    label: 'préstamos',
    create: (c) => createLoan(c, { linked_wallet_id: c.walletId }),
  },
  'LoanPayment.source_wallet_id': {
    label: 'pagos de préstamo',
    create: (c) => createLoan(c, {}, c.walletId),
  },
  'LenderPayment.source_wallet_id': {
    label: 'abonos a prestamistas',
    create: (c) =>
      prisma.lenderPayment.create({
        data: {
          ...c.owner, lender_id: c.lenderId, amount: '10', paid_at: DAY, mode: 'WALLET', source_wallet_id: c.walletId,
        },
      }),
  },
  'BudgetAllocation.wallet_id': {
    label: 'presupuestos',
    create: (c) =>
      prisma.budgetAllocation.create({
        data: { budget_id: c.budgetId, wallet_id: c.walletId, category_id: c.categoryId, amount: '10' },
      }),
  },
  'BudgetFortnightAdjustmentAllocation.wallet_id': {
    label: 'ajustes de presupuesto',
    create: (c) =>
      prisma.budgetFortnightAdjustment.create({
        data: {
          ...c.owner, budget_id: c.budgetId, year: 2030, month: 1, period: 'FIRST', kind: 'AMOUNTS',
          allocations: { create: [{ wallet_id: c.walletId, category_id: c.categoryId, amount: '10' }] },
        },
      }),
  },
  'CreditCardStatementImport.wallet_id': {
    label: 'estados de cuenta importados',
    create: (c) =>
      prisma.creditCardStatementImport.create({
        data: { ...c.owner, provider: 'LIVERPOOL', wallet_id: c.walletId, created_by_user_id: c.owner.user_id },
      }),
  },
  'CreditCardPaymentPlan.credit_card_wallet_id': {
    label: 'planes de pago de tarjeta',
    create: (c) =>
      prisma.creditCardPaymentPlan.create({
        data: { ...c.owner, credit_card_wallet_id: c.walletId, fortnight_id: c.fortnightId, planned_amount: '10' },
      }),
  },
  'CreditCardScheduledPayment.credit_card_wallet_id': {
    label: 'pagos programados de tarjeta',
    create: (c) =>
      prisma.creditCardScheduledPayment.create({
        data: { ...c.owner, credit_card_wallet_id: c.walletId, due_date: DAY, amount: '10' },
      }),
  },
  'CreditCardInstallmentPlan.credit_card_wallet_id': {
    label: 'compras a meses',
    create: (c) =>
      prisma.creditCardInstallmentPlan.create({
        data: {
          ...c.owner, credit_card_wallet_id: c.walletId, name: 'Tele', installment_amount: '10', total_installments: 3,
        },
      }),
  },
}

/** Closed periods keep `wallet_name`, so they still read without the wallet. */
const NOT_BLOCKING = ['BudgetPeriodSnapshotAllocation.wallet_id']

/** Deleting a card removes its payments and unlinks its loans instead of refusing. */
const CARD_HANDLES = [
  'CreditCardPayment.credit_card_wallet_id',
  'CreditCardPayment.source_wallet_id',
  'Loan.source_wallet_id',
  'Loan.linked_wallet_id',
  'LoanPayment.source_wallet_id',
]

const seed = async (card: boolean): Promise<Ctx> => {
  const user = await prisma.user.create({
    data: { name: 'Prueba', email: `${randomUUID()}@example.test`, password: 'x' },
  })
  const owner: Owner = { user_id: user.id, house_id: null }
  const wallet = await prisma.wallet.create({
    data: card
      ? { ...owner, name: 'Tarjeta', type: 'CREDIT_CARD', amount: '100', credit_limit: '1000', cutoff_day: 5, due_day: 25 }
      : { ...owner, name: 'Débito', type: 'DEBIT_CARD', amount: '100' },
  })
  const other = await prisma.wallet.create({
    data: { ...owner, name: 'Otra', type: 'DEBIT_CARD', amount: '500' },
  })
  const category = await prisma.category.create({ data: { ...owner, name: 'Casa' } })
  const fortnight = await prisma.fortnight.create({
    data: { ...owner, start_date: DAY, end_date: DAY, label: '1ª', month: 1, year: 2030, period: 'FIRST' },
  })
  const budget = await prisma.budget.create({
    data: { ...owner, name: 'Comida', total_amount: '10', frequency: 'BIWEEKLY' },
  })
  const lender = await prisma.lender.create({ data: { ...owner, name: 'Mercado Libre' } })
  return {
    owner,
    walletId: wallet.id,
    otherId: other.id,
    categoryId: category.id,
    fortnightId: fortnight.id,
    budgetId: budget.id,
    lenderId: lender.id,
  }
}

const countPointing = async (column: string): Promise<number> => {
  const [table, name] = column.split('.')
  const { rows } = await testPool().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM "${table}" WHERE "${name}" = $1`,
    [ctx.walletId],
  )
  return rows[0]!.n
}

const balances = async () =>
  (await prisma.wallet.findMany({ where: ctx.owner, orderBy: { id: 'asc' } })).map((row) => [
    row.id,
    String(row.amount),
  ])

const inUse = (subject: string, label: string) => ({
  code: 'WALLET_IN_USE',
  message: `${subject} no puede eliminarse porque tiene ${label}. Desactívala desde Editar si ya no la usas.`,
})

describe.skipIf(!DB_URL)('deleting a wallet (DB)', () => {
  afterAll(async () => {
    await prisma.$disconnect()
    await closeTestPool()
  })

  it('every wallet column in the database has a decision', async () => {
    const { rows } = await testPool().query<{ col: string }>(
      `SELECT table_name || '.' || column_name AS col FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name LIKE '%wallet_id'
       UNION
       SELECT rel.relname || '.' || att.attname FROM pg_constraint con
         JOIN pg_class rel ON rel.oid = con.conrelid
         JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
        WHERE con.contype = 'f' AND con.confrelid = '"Wallet"'::regclass`,
    )
    expect(rows.map((row) => row.col).sort()).toEqual([...Object.keys(CASES), ...NOT_BLOCKING].sort())
  })

  describe('wallet', () => {
    beforeEach(() => asActor(async () => { ctx = await seed(false) }))

    it.each(Object.entries(CASES))('refuses and changes nothing: %s', (column, { label, create }) =>
      asActor(async () => {
        await create(ctx)
        const before = await balances()
        await expect(deleteWalletIfUnusedForOwner(ctx.walletId, ctx.owner)).rejects.toMatchObject(
          inUse('La billetera', label),
        )
        expect(await countPointing(column)).toBe(1)
        expect(await balances()).toEqual(before)
      }),
    )

    it('deletes an unused wallet and leaves the others alone', () =>
      asActor(async () => {
        await deleteWalletIfUnusedForOwner(ctx.walletId, ctx.owner)
        expect(await balances()).toEqual([[ctx.otherId, '500']])
      }))
  })

  describe('card', () => {
    beforeEach(() => asActor(async () => { ctx = await seed(true) }))

    it.each(Object.entries(CASES).filter(([column]) => !CARD_HANDLES.includes(column)))(
      'refuses and changes nothing: %s',
      (column, { label, create }) =>
        asActor(async () => {
          await create(ctx)
          const before = await balances()
          await expect(deleteCreditCardForOwner(ctx.walletId, ctx.owner)).rejects.toMatchObject(
            inUse('La tarjeta', label),
          )
          expect(await countPointing(column)).toBe(1)
          expect(await balances()).toEqual(before)
        }),
    )

    it('removes its payments and unlinks its loans, which stay', () =>
      asActor(async () => {
        for (const column of CARD_HANDLES) await CASES[column]!.create(ctx)
        await deleteCreditCardForOwner(ctx.walletId, ctx.owner)
        expect(await balances()).toEqual([[ctx.otherId, '500']])
        expect(await prisma.creditCardPayment.count({ where: ctx.owner })).toBe(0)
        const loans = await prisma.loan.findMany({ where: ctx.owner, include: { payments: true } })
        expect(loans).toHaveLength(3)
        for (const loan of loans) {
          expect(loan).toMatchObject({ source_wallet_id: null, linked_wallet_id: null })
          expect(loan.payments).toEqual([expect.objectContaining({ source_wallet_id: null })])
        }
      }))
  })
})
