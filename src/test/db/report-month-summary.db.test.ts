import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * The summary of a month is its two quincenas added up. Wallet balances are today's
 * money, so they count once. Today is 20 jun 2026.
 */
type Period = 'FIRST' | 'SECOND'

describe.skipIf(!DB_URL)('summary of a whole month (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let reports: typeof import('@/lib/finance/report-summary.service')
  let budgets: typeof import('@/lib/finance/monthly-budget-panel.service')
  let budgetService: typeof import('@/lib/finance/budget.service')
  let fortnights: typeof import('@/lib/fortnights')
  let owner: { user_id: number; house_id: null }
  let categoryId: number
  let cashId: number

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)
  const quincena = (year: number, month: number, period: Period) =>
    asSystem(async () =>
      (await fortnights.resolveOrCreateFortnight({ ownerType: 'user', ownerId: owner.user_id, year, month, period })).id,
    )
  const quincenaOf = (day: string) => {
    const ref = getCalendarFortnightRefForYmd(day)
    return quincena(ref.year, ref.month, ref.period)
  }
  const expense = async (day: string, amount: number, is_paid: boolean, wallet_id = cashId) => {
    const fortnight_id = await quincenaOf(day)
    return asSystem(() =>
      prisma.expense.create({
        data: {
          ...owner,
          description: 'Gasto',
          amount,
          is_paid,
          payment_date: parseCalendarDate(day),
          wallet_id,
          category_id: categoryId,
          fortnight_id,
        },
      }),
    )
  }
  const income = async (day: string, amount: number, source: string | null = null) => {
    const fortnight_id = await quincenaOf(day)
    return asSystem(() => prisma.income.create({ data: { ...owner, amount, source, received_at: parseCalendarDate(day), fortnight_id } }))
  }
  const card = (due_day: number) =>
    asSystem(() =>
      prisma.wallet.create({
        data: { ...owner, name: `Pago ${due_day}`, type: 'CREDIT_CARD', amount: 9000, credit_limit: 90000, cutoff_day: 10, due_day },
      }),
    )
  const loan = (days: string[], amount: number, payment_source: 'WALLET' | 'PAYROLL_DEDUCTION' = 'WALLET') =>
    asSystem(async () => {
      const lender = await prisma.lender.create({ data: { ...owner, name: `Banco ${randomUUID()}` } })
      return prisma.loan.create({
        data: {
          ...owner,
          name: 'Auto',
          lender: lender.name,
          lender_id: lender.id,
          principal_amount: amount * days.length,
          payment_amount: amount,
          payment_count: days.length,
          frequency: 'MONTHLY',
          type: 'PERSONAL',
          payment_source,
          start_date: parseCalendarDate(days[0]!),
          payments: {
            create: days.map((day, index) => ({ sequence: index + 1, due_date: parseCalendarDate(day), amount })),
          },
        },
      })
    })

  const summary = (month: number, period: Period | null, planning = true) =>
    asSystem(() =>
      reports.getReportSummary({
        ownerFilter: owner,
        year: '2026',
        month: String(month),
        period,
        excludeCreditInstallment: planning,
      }),
    )
  const figures = (s: Awaited<ReturnType<typeof summary>>) => ({
    income: s.totalIncome,
    expense: s.totalExpense,
    paid: s.totalPaid,
    unpaid: s.totalUnpaid,
    balance: s.balance,
    budget: s.planningBudgetRemaining ?? 0,
    cards: s.planningCardStatementDue?.total ?? 0,
    loans: s.planningWalletLoanDue?.total ?? 0,
    payroll: s.planningPayrollLoanDeduction?.total ?? 0,
    count: s.planningExpenseCount ?? 0,
    unpaidCount: s.planningUnpaidExpenseCount ?? 0,
  })
  /** Checks month = 1ª + 2ª, figure by figure, and returns the month. */
  const monthIsItsQuincenas = async (month: number, planning = true) => {
    const whole = await summary(month, null, planning)
    const first = figures(await summary(month, 'FIRST', planning))
    const second = figures(await summary(month, 'SECOND', planning))
    const total = figures(whole)
    for (const key of Object.keys(total) as Array<keyof typeof total>) {
      expect([key, total[key]]).toEqual([key, expect.closeTo(first[key] + second[key], 6)])
    }
    return whole
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T18:00:00Z') })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    reports = await import('@/lib/finance/report-summary.service')
    budgets = await import('@/lib/finance/monthly-budget-panel.service')
    budgetService = await import('@/lib/finance/budget.service')
    fortnights = await import('@/lib/fortnights')
  })
  beforeEach(async () => {
    await asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Mes', email: `mes-${randomUUID()}@example.test`, password: 'x' },
      })
      owner = { user_id: user.id, house_id: null }
      categoryId = (await prisma.category.create({ data: { ...owner, name: 'Varios', kind: 'EXPENSE' } })).id
      cashId = (await prisma.wallet.create({ data: { ...owner, name: 'Efectivo', type: 'CASH', amount: 5000 } })).id
    })
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  it('adds the card and loan payments still due, each once', async () => {
    const [due5, due20, due31] = [await card(5), await card(20), await card(31)]
    // Statement 11 may – 10 jun: due 5 jul, 20 jun and 30 jun (31 in a 30-day month).
    await expense('2026-06-02', 100, true, due5.id)
    await expense('2026-06-02', 200, true, due20.id)
    await expense('2026-06-02', 400, true, due31.id)
    await loan(['2026-06-30', '2026-07-31'], 1000)
    await loan(['2026-07-20'], 30, 'PAYROLL_DEDUCTION')
    await income('2026-07-10', 6000)
    await income('2026-07-20', 7000)
    await expense('2026-07-10', 50, true)
    await expense('2026-07-20', 60, false)

    const july = await monthIsItsQuincenas(7)
    // Card due day 31 and the loan of 30 jun are in the 1ª of July; the loan of 31 jul is August's.
    expect(figures(july)).toMatchObject({
      income: 13000,
      cards: 500,
      loans: 1000,
      payroll: 30,
      paid: 50,
      unpaid: 1560,
      expense: 1610,
      balance: 13000 - 30 - 1610,
    })
    expect(figures(await monthIsItsQuincenas(6))).toMatchObject({ cards: 200, loans: 0 })
    expect(figures(await monthIsItsQuincenas(8))).toMatchObject({ loans: 1000 })
  })

  it('a card due on day 30 has two payments in July', async () => {
    const due30 = await card(30)
    await expense('2026-06-02', 400, true, due30.id)
    await expense('2026-06-15', 70, true, due30.id)
    const july = await monthIsItsQuincenas(7)
    expect(figures(july)).toMatchObject({ cards: 470, unpaid: 470 })
    expect(july.planningCardStatementDue?.cardCount).toBe(2)
  })

  it('a payment recorded on the last day of a month is counted once', async () => {
    const due31 = await card(31)
    await expense('2026-06-02', 400, true, due31.id)
    await quincena(2026, 7, 'FIRST')
    await quincena(2026, 7, 'SECOND')
    await asSystem(() =>
      prisma.creditCardPayment.create({
        data: { ...owner, credit_card_wallet_id: due31.id, amount: 150, paid_at: parseCalendarDate('2026-06-30') },
      }),
    )
    expect(figures(await monthIsItsQuincenas(6))).toMatchObject({ paid: 0, unpaid: 0 })
    expect(figures(await monthIsItsQuincenas(7))).toMatchObject({ paid: 150, unpaid: 250, expense: 400 })
  })

  it('takes the budget remainder of both quincenas and the wallets once', async () => {
    await income('2026-07-10', 6000)
    await income('2026-07-20', 7000)
    await quincena(2026, 6, 'SECOND')
    const budget = await asSystem(() =>
      budgetService.createBudget('user', owner.user_id, {
        name: 'Súper',
        allocated_amount: 3000,
        frequency: 'BIWEEKLY',
        recurrent: true,
        allocations: [{ wallet_id: null, category_id: categoryId, amount: 3000 }],
      }),
    )
    // The database clock is not faked.
    await testPool().query(`UPDATE "Budget" SET created_at = '2026-06-20 12:00:00' WHERE id = $1`, [budget.id])
    await expense('2026-07-10', 1200, true)
    const panel = await asSystem(() => budgets.getMonthlyBudgetPanel(owner, 2026, 7))
    expect([panel.first.available, panel.second.available]).toEqual([1800, 3000])
    const july = await monthIsItsQuincenas(7)
    expect(july.planningBudgetRemaining).toBeCloseTo(panel.first.available + panel.second.available, 6)
    expect(july.balance).toBeCloseTo(13000 - 1200 - 4800, 6)
    expect(july.fundingWalletBalanceTotal).toBe(5000)
    expect(july.fundingNetVsPendingExpense).toBeCloseTo(5000 - july.planningBudgetRemaining!, 6)
  })

  it('an adjusted income replaces only its own quincena', async () => {
    await income('2026-07-10', 6000)
    await income('2026-07-10', 9000, '__OVERRIDE__')
    await income('2026-07-20', 7000)
    expect((await monthIsItsQuincenas(7)).totalIncome).toBe(16000)
    expect((await monthIsItsQuincenas(7, false)).totalIncome).toBe(16000)
  })

  it('works with one quincena created, or none', async () => {
    await loan(['2026-07-05', '2026-08-20'], 1000)
    await income('2026-07-10', 6000)
    expect(await prisma.fortnight.count({ where: { ...owner, year: 2026, month: 7 } })).toBe(1)
    expect(figures(await monthIsItsQuincenas(7))).toMatchObject({ income: 6000, unpaid: 1000, balance: 5000 })
    expect(await prisma.fortnight.count({ where: { ...owner, year: 2026, month: 8 } })).toBe(0)
    expect(figures(await monthIsItsQuincenas(8))).toMatchObject({ income: 0, unpaid: 1000, balance: -1000 })
    expect(figures(await monthIsItsQuincenas(9))).toMatchObject({ income: 0, expense: 0, balance: 0 })
  })

  it('without the planning view it is still only what is recorded', async () => {
    await loan(['2026-07-05'], 1000)
    await expense('2026-07-10', 50, false)
    expect(figures(await monthIsItsQuincenas(7, false))).toMatchObject({ expense: 50, unpaid: 50, loans: 0 })
  })
})
