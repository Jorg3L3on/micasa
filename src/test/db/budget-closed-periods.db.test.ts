import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * Editing a budget without changing how often it repeats (MIC-30): periods that
 * already closed keep the amount and categories they had, in every screen; the
 * period in progress and later ones follow the budget. Runs the app's own
 * services against a real Postgres.
 */
describe.skipIf(!DB_URL)('closed budget periods after an edit (DB)', () => {
  type Services = {
    prisma: typeof import('@/lib/prisma').default
    runWithAuditActor: typeof import('@/lib/server/audit/audit-context').runWithAuditActor
    budget: typeof import('@/lib/finance/budget.service')
    adjustments: typeof import('@/lib/finance/budget-adjustment.service')
    periods: typeof import('@/lib/finance/budget-period.service')
    lists: typeof import('@/lib/finance/budget-period-list.service')
    history: typeof import('@/lib/finance/budget-history.service')
    panel: typeof import('@/lib/finance/monthly-budget-panel.service')
    report: typeof import('@/lib/finance/report-summary.service')
    windows: typeof import('@/lib/finance/budget-period-windows')
    dates: typeof import('@/lib/calendar-dates')
  }
  type Frequency = 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'CUSTOM'
  type Quincena = 'first' | 'second'
  let s: Services
  const userIds: number[] = []
  const asActor = <T>(fn: () => Promise<T>) =>
    s.runWithAuditActor({ source: 'SYSTEM', label: 'budget-closed-periods.db.test' }, fn)

  const MONTHS = [9, 10, 11]
  const CUSTOM_DATES = { start_date: '2026-09-03', end_date: '2026-09-20' }

  /** 12:00 in Mexico City on `ymd`. */
  const goTo = (ymd: string) =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${ymd}T18:00:00.000Z`) })

  /** A budget of 700 for Despensa, created on Sep 2. */
  const createBudget = async (frequency: Frequency = 'BIWEEKLY', walletName?: string) => {
    goTo('2026-09-02')
    const user = await s.prisma.user.create({
      data: { name: 'Prueba Cierre', email: `cierre-${randomUUID()}@example.test`, password: 'x' },
    })
    userIds.push(user.id)
    for (const month of MONTHS) {
      for (const period of ['FIRST', 'SECOND'] as const) {
        const bounds = s.windows.getCanonicalFortnightBounds(2026, month, period)
        await s.prisma.fortnight.create({
          data: { ...bounds, label: `2026-${month}-${period}`, year: 2026, month, period, user_id: user.id },
        })
      }
    }
    const food = await s.prisma.category.create({ data: { name: 'Despensa', user_id: user.id } })
    const transport = await s.prisma.category.create({ data: { name: 'Transporte', user_id: user.id } })
    const wallet = walletName
      ? await s.prisma.wallet.create({
          data: { name: walletName, type: 'DEBIT_CARD', provider_icon_key: 'nu', user_id: user.id },
        })
      : null
    const budget = await s.budget.createBudget('user', user.id, {
      name: 'Casa',
      allocated_amount: 700,
      frequency,
      recurrent: true,
      ...(frequency === 'CUSTOM' ? CUSTOM_DATES : {}),
      allocations: [{ wallet_id: wallet?.id ?? null, category_id: food.id, amount: 700 }],
    })
    await testPool().query(`UPDATE "Budget" SET created_at = '2026-09-02 12:00:00' WHERE id = $1`, [budget.id])
    return {
      id: budget.id,
      frequency,
      owner: { user_id: user.id, house_id: null },
      foodId: food.id,
      transportId: transport.id,
      walletId: wallet?.id ?? null,
    }
  }
  type TestBudget = Awaited<ReturnType<typeof createBudget>>

  const edit = (budget: TestBudget, amount: number, categoryId = budget.foodId) =>
    s.budget.updateBudget(budget.id, budget.owner, {
      name: 'Casa',
      allocated_amount: amount,
      frequency: budget.frequency,
      recurrent: true,
      ...(budget.frequency === 'CUSTOM' ? CUSTOM_DATES : {}),
      allocations: [{ wallet_id: null, category_id: categoryId, amount }],
    })

  const setCategory = (budget: TestBudget, categoryId: number) =>
    s.budget.updateBudgetAllocations(budget.id, budget.owner, [
      { wallet_id: null, category_id: categoryId, amount: 700 },
    ])

  const openMonth = ({ owner }: TestBudget, month: number) =>
    s.panel.getMonthlyBudgetPanel(owner, 2026, month)

  const quincena = async (budget: TestBudget, month: number, which: Quincena) =>
    (await openMonth(budget, month))[which]

  const history = async ({ owner }: TestBudget, month: number) =>
    (await s.history.listHistoryPeriods(owner, 2026, month)).flatMap((group) => group.periods)

  const reportBalance = async ({ owner }: TestBudget, month: number, period: 'FIRST' | 'SECOND') =>
    (
      await s.report.getReportSummary({
        ownerFilter: owner,
        year: '2026',
        month: String(month),
        period,
        excludeCreditInstallment: true,
      })
    ).balance

  /** Every number the screens show for September, which closed long before the edits. */
  const september = async (budget: TestBudget) => ({
    panel: await openMonth(budget, 9),
    history: await history(budget, 9),
    balances: [await reportBalance(budget, 9, 'FIRST'), await reportBalance(budget, 9, 'SECOND')],
  })

  const spend = async (budget: TestBudget, categoryId: number, ymd: string, amount: number) => {
    const day = s.dates.parseCalendarDate(ymd)
    const fortnight = await s.prisma.fortnight.findFirstOrThrow({
      where: { ...budget.owner, start_date: { lte: day }, end_date: { gte: day } },
    })
    return s.prisma.expense.create({
      data: {
        description: 'Gasto',
        amount,
        is_paid: true,
        payment_date: day,
        category_id: categoryId,
        user_id: budget.owner.user_id,
        fortnight_id: fortnight.id,
      },
    })
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL!
    s = {
      prisma: (await import('@/lib/prisma')).default,
      runWithAuditActor: (await import('@/lib/server/audit/audit-context')).runWithAuditActor,
      budget: await import('@/lib/finance/budget.service'),
      adjustments: await import('@/lib/finance/budget-adjustment.service'),
      periods: await import('@/lib/finance/budget-period.service'),
      lists: await import('@/lib/finance/budget-period-list.service'),
      history: await import('@/lib/finance/budget-history.service'),
      panel: await import('@/lib/finance/monthly-budget-panel.service'),
      report: await import('@/lib/finance/report-summary.service'),
      windows: await import('@/lib/finance/budget-period-windows'),
      dates: await import('@/lib/calendar-dates'),
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  afterAll(async () => {
    const pool = testPool()
    for (const table of ['Expense', 'BudgetFortnightAdjustment', 'Budget', 'Wallet', 'Category', 'Fortnight']) {
      await pool.query(`DELETE FROM "${table}" WHERE user_id = ANY($1)`, [userIds])
    }
    await pool.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds])
    await closeTestPool()
  })

  const FREQUENCIES: Frequency[] = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'CUSTOM']
  const EDITS = [
    ['the amount', (budget: TestBudget) => edit(budget, 300)],
    ['the categories', (budget: TestBudget) => setCategory(budget, budget.transportId)],
    ['both', (budget: TestBudget) => edit(budget, 300, budget.transportId)],
  ] as const

  it.each(FREQUENCIES.flatMap((f) => EDITS.map(([what, run]) => [f, what, run] as const)))(
    '%s: changing %s leaves a closed month as it was',
    (frequency, _what, run) =>
      asActor(async () => {
        const budget = await createBudget(frequency)
        await spend(budget, budget.foodId, '2026-09-10', 50)
        await spend(budget, budget.transportId, '2026-09-10', 20)
        goTo('2026-10-20')
        // Sep 30 starts the 1ª of October, so the history needs that month open too.
        await openMonth(budget, 10)
        const before = await september(budget)
        expect(before.panel.first.totalBudget).toBeGreaterThan(0)

        await run(budget)

        expect(await september(budget)).toEqual(before)
      }),
  )

  it.each(EDITS)('changing %s applies to the quincena in progress and the next ones', (_what, run) =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-20')
      await openMonth(budget, 10)
      await run(budget)
      const stored = await s.prisma.budget.findUniqueOrThrow({
        where: { id: budget.id },
        include: { allocations: true },
      })
      const expected = {
        totalBudget: Number(stored.total_amount),
        allocations: [{ categoryId: stored.allocations[0].category_id }],
      }
      expect(await quincena(budget, 10, 'first')).toMatchObject({
        totalBudget: 700,
        allocations: [{ categoryId: budget.foodId }],
      })
      expect(await quincena(budget, 10, 'second')).toMatchObject(expected)
      expect(await quincena(budget, 11, 'first')).toMatchObject(expected)
      const [active] = await s.lists.listActivePeriods(budget.owner, new Date())
      expect(active.allocated_amount).toBe(expected.totalBudget)
    }),
  )

  it('closes at the end of its last day, not before', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-14')
      await openMonth(budget, 10)
      await edit(budget, 300)
      expect((await quincena(budget, 10, 'first')).totalBudget).toBe(300)
      goTo('2026-10-15')
      await edit(budget, 500)
      expect((await quincena(budget, 10, 'first')).totalBudget).toBe(300)
      expect((await quincena(budget, 10, 'second')).totalBudget).toBe(500)
    }))

  it('weekly: the weeks that closed keep their amount inside the quincena in progress', () =>
    asActor(async () => {
      const budget = await createBudget('WEEKLY')
      goTo('2026-10-20')
      await openMonth(budget, 10)
      await edit(budget, 300)
      // Oct 15 to 17 from the closed week, then Oct 18 to 30 with the new amount.
      expect((await quincena(budget, 10, 'second')).totalBudget).toBeCloseTo((700 / 7) * 3 + (300 / 7) * 13)
    }))

  it.each([
    ['editing it', async (budget: TestBudget) => void (await edit(budget, 300))],
    [
      'pausing it, editing it and resuming it',
      async (budget: TestBudget) => {
        await s.budget.setBudgetActive(budget.id, budget.owner, false)
        await edit(budget, 300)
        await s.budget.setBudgetActive(budget.id, budget.owner, true)
      },
    ],
  ])('a closed month nobody had opened keeps the amount from before %s', (_what, change) =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-20')
      await change(budget)
      const panel = await openMonth(budget, 9)
      expect([panel.first.totalBudget, panel.second.totalBudget]).toEqual([700, 700])
      expect((await history(budget, 9)).map((p) => p.allocated_amount)).toEqual([700, 700])
    }),
  )

  it('a closed period without saved amounts gets the ones from before the edit', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-20')
      await openMonth(budget, 9)
      await s.prisma.budgetPeriodSnapshot.deleteMany({ where: { budget_period: { budget_id: budget.id } } })
      expect((await quincena(budget, 9, 'first')).totalBudget).toBe(700)
      await edit(budget, 300)
      expect((await quincena(budget, 9, 'first')).totalBudget).toBe(700)
      expect((await history(budget, 9)).map((p) => p.allocated_amount)).toEqual([700, 700])
      expect((await quincena(budget, 10, 'second')).totalBudget).toBe(300)
    }))

  it.each([
    ['PAUSE', undefined, 0],
    ['AMOUNTS', 450, 450],
  ] as const)('an adjustment (%s) stays on its quincena once it closes, in Panel and in the history', (kind, total, expected) =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-09-10')
      await openMonth(budget, 9)
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026,
        month: 9,
        period: 'FIRST',
        kind,
        total,
      })
      goTo('2026-10-20')
      await edit(budget, 300, budget.transportId)
      const panel = await openMonth(budget, 9)
      expect([panel.first.totalBudget, panel.second.totalBudget]).toEqual([expected, 700])
      expect(panel.first.budgets[0].templateTotal).toBe(700)
      expect((await history(budget, 9)).map((p) => [p.allocated_amount, p.template_amount])).toEqual([
        [expected, 700],
        [700, 700],
      ])
    }),
  )

  // 1ª of September runs from Aug 31 to Sep 14. Weekly, 700 a week gives it 1,500.
  it.each([
    ['PAUSE', undefined, 0],
    ['AMOUNTS', 750, 0.5],
    ['AMOUNTS', 3000, 2],
  ] as const)('weekly: an adjustment (%s %s) changes each closed week by its days in that quincena', (kind, total, factor) =>
    asActor(async () => {
      const budget = await createBudget('WEEKLY')
      goTo('2026-09-10')
      await openMonth(budget, 9)
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026, month: 9, period: 'FIRST', kind, total,
      })
      goTo('2026-10-20')
      expect((await quincena(budget, 9, 'first')).totalBudget).toBeCloseTo(1500 * factor)
      const weeks = await history(budget, 9)
      const amounts = weeks.map((week) => week.allocated_amount)
      // Aug 30 and Sep 15 to 19 belong to other quincenas and keep 100 a day.
      expect(amounts).toHaveLength(4)
      expect(amounts[0]).toBeCloseTo(100 + 600 * factor)
      expect(amounts[1]).toBeCloseTo(700 * factor)
      expect(amounts[2]).toBeCloseTo(200 * factor + 500)
      expect(amounts[3]).toBe(700)
      expect(weeks.map((week) => week.adjustment?.kind ?? null)).toEqual([kind, kind, kind, null])
      expect(weeks.map((week) => week.template_amount)).toEqual([700, 700, 700, 700])
      expect(weeks[0].allocations[0].amount).toBeCloseTo(amounts[0])
    }),
  )

  it.each([
    ['PAUSE', undefined, 0],
    ['AMOUNTS', 1000, 1000],
  ] as const)('daily: the closed days of an adjusted quincena (%s) add up to what Panel shows', (kind, total, expected) =>
    asActor(async () => {
      const budget = await createBudget('DAILY')
      goTo('2026-09-10')
      await openMonth(budget, 9)
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026, month: 9, period: 'FIRST', kind, total,
      })
      goTo('2026-10-20')
      const panel = await openMonth(budget, 9)
      expect(panel.first.totalBudget).toBeCloseTo(expected)
      const days = await history(budget, 9)
      const sum = (from: string, to: string) =>
        days
          .filter((day) => day.start_date.slice(0, 10) >= from && day.start_date.slice(0, 10) <= to)
          .reduce((acc, day) => acc + day.allocated_amount, 0)
      expect(sum('2026-08-31', '2026-09-14')).toBeCloseTo(panel.first.totalBudget)
      expect(sum('2026-09-15', '2026-09-29')).toBeCloseTo(panel.second.totalBudget)
    }),
  )

  it('a closed week in the quincena in progress already shows its part of the adjustment', () =>
    asActor(async () => {
      const budget = await createBudget('WEEKLY')
      goTo('2026-09-10')
      await openMonth(budget, 9)
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026, month: 9, period: 'FIRST', kind: 'AMOUNTS', total: 750,
      })
      const weeks = await history(budget, 9)
      expect(weeks).toHaveLength(1)
      expect(weeks[0].allocated_amount).toBeCloseTo(400)
    }))

  it('one-time: an adjusted quincena counts the same in the history', () =>
    asActor(async () => {
      const budget = await createBudget('CUSTOM')
      goTo('2026-09-10')
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026, month: 9, period: 'FIRST', kind: 'AMOUNTS', total: 100,
      })
      goTo('2026-10-20')
      const panel = await openMonth(budget, 9)
      const [period] = await history(budget, 9)
      expect(period.allocated_amount).toBeCloseTo(panel.first.totalBudget + panel.second.totalBudget)
      expect(panel.first.totalBudget).toBeCloseTo(100)
    }))

  it('adjusting a quincena whose first weeks closed with another category gives the total asked for', () =>
    asActor(async () => {
      const budget = await createBudget('WEEKLY')
      goTo('2026-10-20')
      await openMonth(budget, 10)
      await setCategory(budget, budget.transportId)
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026,
        month: 10,
        period: 'SECOND',
        kind: 'AMOUNTS',
        total: 1000,
      })
      expect((await quincena(budget, 10, 'second')).totalBudget).toBeCloseTo(1000)
    }))

  it('a renamed category shows its new name and a deleted one the saved name', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-20')
      await openMonth(budget, 9)
      await setCategory(budget, budget.transportId)
      await s.prisma.category.update({ where: { id: budget.foodId }, data: { name: 'Súper' } })
      const name = async () => (await quincena(budget, 9, 'first')).allocations.map((a) => [a.categoryName, a.budgeted])
      expect(await name()).toEqual([['Súper', 700]])
      await s.prisma.category.delete({ where: { id: budget.foodId } })
      expect(await name()).toEqual([['Despensa', 700]])
    }))

  it('a wallet the budget no longer uses keeps its icon, and its saved name once deleted', () =>
    asActor(async () => {
      const budget = await createBudget('BIWEEKLY', 'Nu')
      goTo('2026-10-20')
      await openMonth(budget, 9)
      await setCategory(budget, budget.foodId)
      const row = async () => (await quincena(budget, 9, 'first')).allocations[0]
      expect(await row()).toMatchObject({ walletId: budget.walletId, walletName: 'Nu', walletProviderIconKey: 'nu' })
      await s.prisma.wallet.delete({ where: { id: budget.walletId! } })
      expect(await row()).toMatchObject({ walletName: 'Nu', walletProviderIconKey: null, budgeted: 700 })
    }))
})
