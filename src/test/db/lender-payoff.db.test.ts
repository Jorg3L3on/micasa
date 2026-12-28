import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

/** Liquidar against real rows: one payment, the calendar closed, and an exact undo. */
describe.skipIf(!DB_URL)('lender payoff (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let service: typeof import('@/lib/finance/lender.service')
  let loans: typeof import('@/lib/finance/loan.service')
  let asActor: <T>(fn: () => Promise<T>) => Promise<T>
  let owner: { user_id: number; house_id: null }
  let walletId: number
  let lenderId: number
  let fridge: number
  let bike: number

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    service = await import('@/lib/finance/lender.service')
    loans = await import('@/lib/finance/loan.service')
    const { runWithAuditActor } = await import('@/lib/server/audit/audit-context')
    asActor = (fn) => runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)
  })
  afterAll(async () => {
    await prisma.$disconnect()
    await closeTestPool()
  })

  const makeUser = () =>
    prisma.user.create({
      data: { name: 'Prueba', email: `${randomUUID()}@example.test`, password: 'x' },
    })

  const makeLoan = (name: string, amounts: number[], source: 'WALLET' | 'PAYROLL_DEDUCTION' = 'WALLET') =>
    prisma.loan.create({
      data: {
        user_id: owner.user_id,
        name,
        lender: 'Mercado Libre',
        lender_id: lenderId,
        type: source === 'WALLET' ? 'PERSONAL' : 'PAYROLL',
        principal_amount: '1000',
        payment_amount: String(amounts[0]),
        payment_count: amounts.length,
        frequency: 'MONTHLY',
        start_date: new Date('2030-01-10T12:00:00Z'),
        payment_source: source,
        source_wallet_id: source === 'WALLET' ? walletId : null,
        payments: {
          create: amounts.map((amount, i) => ({
            sequence: i + 1,
            due_date: new Date(`2030-${String(i + 1).padStart(2, '0')}-10T00:00:00Z`),
            amount: String(amount),
            // First one paid, third one skipped: undo must bring both back as they were.
            status: i === 0 ? 'PAID' : i === 2 ? 'SKIPPED' : 'SCHEDULED',
            paid_at: i === 0 ? new Date('2030-01-10T12:00:00Z') : null,
            note: i === 1 ? 'apunte' : null,
            source_wallet_id: source === 'WALLET' ? walletId : null,
          })),
        },
      },
    })

  beforeEach(() =>
    asActor(async () => {
      owner = { user_id: (await makeUser()).id, house_id: null }
      walletId = (
        await prisma.wallet.create({
          data: { user_id: owner.user_id, name: 'Débito', type: 'DEBIT_CARD', amount: '5000' },
        })
      ).id
      lenderId = (
        await prisma.lender.create({
          data: { user_id: owner.user_id, name: 'Mercado Libre' },
        })
      ).id
      fridge = (await makeLoan('Refrigerador', [300, 300, 300, 300])).id
      bike = (await makeLoan('Bicicleta', [100.5, 100.5, 100.5])).id
    }),
  )

  const snapshot = async () => ({
    payments: await prisma.loanPayment.findMany({
      where: { loan: owner },
      orderBy: { id: 'asc' },
      select: {
        id: true, amount: true, status: true, paid_at: true, note: true,
        source_wallet_id: true, lender_payment_id: true, sequence: true, due_date: true,
      },
    }),
    loans: await prisma.loan.findMany({
      where: owner,
      orderBy: { id: 'asc' },
      select: { id: true, status: true, payment_count: true, principal_amount: true },
    }),
    wallet: String((await prisma.wallet.findUniqueOrThrow({ where: { id: walletId } })).amount),
    expenses: await prisma.expense.count({ where: owner }),
    lenderPayments: await prisma.lenderPayment.count({ where: owner }),
  })

  it('closes one loan with a single smaller payment, and undo restores every row', () =>
    asActor(async () => {
      const before = await snapshot()
      const result = await service.payoffLenderForOwner(lenderId, owner, {
        mode: 'WALLET', paidAt: '2030-02-01', sourceWalletId: walletId, loans: [{ loanId: fridge, amount: 650.25 }],
      })
      expect(result.payment).toMatchObject({
        amount: 650.25,
        installmentCount: 3,
        payoff: { loanIds: [fridge], installmentCount: 3, previousRemaining: 900, savedAmount: 249.75 },
      })
      const loan = result.lender.loans.find((row) => row.id === fridge)!
      expect(loan).toMatchObject({ status: 'PAID_OFF', remainingAmount: 0, paidAmount: 950.25 })
      expect(loan.payments!.map((p) => p.status)).toEqual(['PAID', 'PAID', 'CANCELLED', 'CANCELLED'])
      const after = await snapshot()
      expect(after.wallet).toBe('4349.75')
      expect(after.expenses).toBe(before.expenses + 1)

      await service.undoLenderPaymentForOwner(lenderId, result.payment.id, owner)
      expect(await snapshot()).toEqual(before)
    }))

  it('undo returns no money when the expense was paid again without the discount', () =>
    asActor(async () => {
      const { toggleExpensePaid } = await import('@/lib/finance/expense.service')
      const before = await snapshot()
      const result = await service.payoffLenderForOwner(lenderId, owner, {
        mode: 'WALLET', paidAt: '2030-02-01', sourceWalletId: walletId, loans: [{ loanId: fridge, amount: 300 }],
      })
      const { id } = await prisma.expense.findFirstOrThrow({ where: owner })
      await toggleExpensePaid({ id, paid: false, ownerFilter: owner })
      await toggleExpensePaid({ id, paid: true, ownerFilter: owner, applyWalletDelta: false })
      expect((await snapshot()).wallet).toBe('5000')

      await service.undoLenderPaymentForOwner(lenderId, result.payment.id, owner)
      expect(await snapshot()).toEqual(before)
    }))

  it('keeps the amount of each loan when several close together', () =>
    asActor(async () => {
      const before = await snapshot()
      const result = await service.payoffLenderForOwner(lenderId, owner, {
        mode: 'WALLET', paidAt: '2030-02-01', sourceWalletId: walletId,
        loans: [{ loanId: fridge, amount: 700 }, { loanId: bike, amount: 150 }],
      })
      expect(result.payment).toMatchObject({ amount: 850, payoff: { savedAmount: 251 } })
      const paid = result.loanPayments.filter((row) => row.status === 'PAID')
      expect(paid.map((row) => [row.loanId, row.amount]).sort()).toEqual([[fridge, 700], [bike, 150]].sort())
      expect((await snapshot()).expenses).toBe(before.expenses + 1)
      await service.undoLenderPaymentForOwner(lenderId, result.payment.id, owner)
      expect(await snapshot()).toEqual(before)
    }))

  it('hides the closed installments from the month and keeps the paid one', () =>
    asActor(async () => {
      await service.payoffLenderForOwner(lenderId, owner, {
        mode: 'WALLET', paidAt: '2030-02-01', sourceWalletId: walletId, loans: [{ loanId: fridge, amount: 650 }],
      })
      const april = await loans.listLoanPaymentsForPlannerMonth(owner, 2030, 4)
      expect([...april.first, ...april.second]).toEqual([])
      const february = await loans.listLoanPaymentsForPlannerMonth(owner, 2030, 2)
      expect([...february.first, ...february.second].filter((row) => row.loanId === fridge)).toMatchObject([
        { status: 'PAID', amount: 650 },
      ])
      const april4 = await loans.aggregateLoanPaymentsForFortnights(owner, [
        { id: 1, start_date: new Date('2030-03-31T12:00:00Z'), end_date: new Date('2030-04-29T12:00:00Z') },
      ])
      expect(april4).toMatchObject({ total: 0, count: 0 })
    }))

  it('"Ya lo pagué" and payroll loans move no wallet', () =>
    asActor(async () => {
      const payroll = await makeLoan('Nómina', [200, 200], 'PAYROLL_DEDUCTION')
      const before = await snapshot()
      const result = await service.payoffLenderForOwner(lenderId, owner, {
        mode: 'EXTERNAL', paidAt: '2030-02-01', loans: [{ loanId: payroll.id, amount: 180 }],
      })
      const after = await snapshot()
      expect(after.wallet).toBe(before.wallet)
      expect(after.expenses).toBe(before.expenses)
      await service.undoLenderPaymentForOwner(lenderId, result.payment.id, owner)
      expect(await snapshot()).toEqual(before)
    }))

  it('rejects too little balance, zero, another owner, and touching one closed installment', () =>
    asActor(async () => {
      const before = await snapshot()
      const pay = (amount: number, filter = owner) =>
        service.payoffLenderForOwner(lenderId, filter, {
          mode: 'WALLET', paidAt: '2030-02-01', sourceWalletId: walletId, loans: [{ loanId: fridge, amount }],
        })
      await expect(pay(5000.01)).rejects.toThrow('Saldo insuficiente')
      await expect(pay(0)).rejects.toThrow('mayor a 0')
      const other = await makeUser()
      await expect(pay(100, { user_id: other.id, house_id: null })).rejects.toThrow('Prestamista no encontrado')
      expect(await snapshot()).toEqual(before)

      const { loanPayments } = await pay(600)
      await expect(
        loans.updateLoanPaymentForOwner(loanPayments[0]!.id, owner, { action: 'MARK_SCHEDULED' }),
      ).rejects.toThrow('Deshaz ese pago completo')
      await expect(pay(600)).rejects.toThrow('no está activo')
    }))

  it('undo still returns the money when the paid-off loan was deleted', () =>
    asActor(async () => {
      const { payment } = await service.payoffLenderForOwner(lenderId, owner, {
        mode: 'WALLET', paidAt: '2030-02-01', sourceWalletId: walletId,
        loans: [{ loanId: fridge, amount: 700 }, { loanId: bike, amount: 150 }],
      })
      await loans.deleteLoanForOwner(bike, owner)
      const lender = await service.undoLenderPaymentForOwner(lenderId, payment.id, owner)
      expect(lender.loans).toMatchObject([{ id: fridge, status: 'ACTIVE', remainingAmount: 900 }])
      expect((await snapshot()).expenses).toBe(0)
    }))
})
