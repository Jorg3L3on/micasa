import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * Pausing a budget (MIC-34): the periods it had until then stay in Panel, its
 * balance and reports, with their saved amounts, as Historial shows them. The
 * app's «Desactivar» calls `deleteBudget`, which leaves the same data as a pause.
 * Runs the app's own services against a real Postgres.
 */
describe.skipIf(!DB_URL)('closed periods of a paused budget (DB)', () => {
  type Services = {
    prisma: typeof import('@/lib/prisma').default
    runWithAuditActor: typeof import('@/lib/server/audit/audit-context').runWithAuditActor
    budget: typeof import('@/lib/finance/budget.service')
    adjustments: typeof import('@/lib/finance/budget-adjustment.service')
    periods: typeof import('@/lib/finance/budget-period.service')
    panel: typeof import('@/lib/finance/monthly-budget-panel.service')
    report: typeof import('@/lib/finance/report-summary.service')
    windows: typeof import('@/lib/finance/budget-period-windows')
    dates: typeof import('@/lib/calendar-dates')
  }
  type Frequency = 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'CUSTOM'
  let s: Services
  const userIds: number[] = []
  const asActor = <T>(fn: () => Promise<T>) =>
    s.runWithAuditActor({ source: 'SYSTEM', label: 'budget-paused-periods.db.test' }, fn)

  const MONTHS = [9, 10, 11]
  const CUSTOM_DATES = { start_date: '2026-09-03', end_date: '2026-09-20' }

  /** 12:00 in Mexico City on `ymd`. */
  const goTo = (ymd: string) =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${ymd}T18:00:00.000Z`) })

  /** A budget of 700 for Despensa, created on Sep 2, with 50 spent on Sep 10. */
  const createBudget = async (frequency: Frequency = 'BIWEEKLY') => {
    goTo('2026-09-02')
    const user = await s.prisma.user.create({
      data: { name: 'Prueba Pausa', email: `pausa-${randomUUID()}@example.test`, password: 'x' },
    })
    userIds.push(user.id)
    const owner = { user_id: user.id, house_id: null }
    for (const month of MONTHS) {
      for (const period of ['FIRST', 'SECOND'] as const) {
        const bounds = s.windows.getCanonicalFortnightBounds(2026, month, period)
        await s.prisma.fortnight.create({
          data: { ...bounds, label: `2026-${month}-${period}`, year: 2026, month, period, user_id: user.id },
        })
      }
    }
    const food = await s.prisma.category.create({ data: { name: 'Despensa', user_id: user.id } })
    const budget = await s.budget.createBudget('user', user.id, {
      name: 'Casa',
      allocated_amount: 700,
      frequency,
      recurrent: true,
      ...(frequency === 'CUSTOM' ? CUSTOM_DATES : {}),
      allocations: [{ wallet_id: null, category_id: food.id, amount: 700 }],
    })
    await testPool().query(`UPDATE "Budget" SET created_at = '2026-09-02 12:00:00' WHERE id = $1`, [budget.id])
    const day = s.dates.parseCalendarDate('2026-09-10')
    const fortnight = await s.prisma.fortnight.findFirstOrThrow({
      where: { ...owner, year: 2026, month: 9, period: 'FIRST' },
    })
    await s.prisma.expense.create({
      data: {
        description: 'Gasto',
        amount: 50,
        is_paid: true,
        payment_date: day,
        category_id: food.id,
        user_id: user.id,
        fortnight_id: fortnight.id,
      },
    })
    return { id: budget.id, frequency, owner, foodId: food.id }
  }
  type TestBudget = Awaited<ReturnType<typeof createBudget>>

  /**
   * Pauses or resumes, and dates the audit row on the faked day: Postgres stamps
   * it with the real one. The log is append-only, hence the replica role.
   */
  const setActive = async (budget: TestBudget, active: boolean) => {
    await s.budget.setBudgetActive(budget.id, budget.owner, active)
    const client = await testPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL session_replication_role = replica')
      await client.query(
        `UPDATE "AuditLog" SET occurred_at = $1::timestamp WHERE id = (
           SELECT max(id) FROM "AuditLog"
           WHERE entity_type = 'Budget' AND entity_id = $2 AND 'active' = ANY(changed_fields))`,
        [`${s.dates.todayCalendarDate()} 12:00:00`, String(budget.id)],
      )
      await client.query('COMMIT')
    } finally {
      client.release()
    }
  }
  const pause = (budget: TestBudget) => setActive(budget, false)
  const resume = (budget: TestBudget) => setActive(budget, true)

  const openMonth = ({ owner }: TestBudget, month: number) =>
    s.panel.getMonthlyBudgetPanel(owner, 2026, month)

  /** What Panel gives each quincena of the month. */
  const totals = async (budget: TestBudget, month: number) => {
    const { first, second } = await openMonth(budget, month)
    return [first.totalBudget, second.totalBudget]
  }

  const history = async ({ owner }: TestBudget, month: number) =>
    (await s.periods.listHistoryPeriods(owner, 2026, month)).flatMap((group) => group.periods)
  const historyTotals = async (budget: TestBudget, month: number) =>
    (await history(budget, month)).map((period) => period.allocated_amount)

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

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL!
    s = {
      prisma: (await import('@/lib/prisma')).default,
      runWithAuditActor: (await import('@/lib/server/audit/audit-context')).runWithAuditActor,
      budget: await import('@/lib/finance/budget.service'),
      adjustments: await import('@/lib/finance/budget-adjustment.service'),
      periods: await import('@/lib/finance/budget-period.service'),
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
    for (const table of ['Expense', 'BudgetFortnightAdjustment', 'Budget', 'Category', 'Fortnight']) {
      await pool.query(`DELETE FROM "${table}" WHERE user_id = ANY($1)`, [userIds])
    }
    await pool.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds])
    await closeTestPool()
  })

  const FREQUENCIES: Frequency[] = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'CUSTOM']
  const WAYS = [
    ['pausing', pause],
    ['deleting', (budget: TestBudget) => s.budget.deleteBudget(budget.id, budget.owner)],
  ] as const

  it.each(FREQUENCIES.flatMap((f) => WAYS.map(([how, run]) => [f, how, run] as const)))(
    '%s: %s it leaves a closed month as it was in Panel, the balance and the history',
    (frequency, _how, stop) =>
      asActor(async () => {
        const budget = await createBudget(frequency)
        goTo('2026-10-20')
        // Sep 30 starts the 1ª of October, so the history needs that month open too.
        await openMonth(budget, 10)
        const september = async () => ({
          panel: await openMonth(budget, 9),
          history: (await history(budget, 9)).map(({ active: _active, ...period }) => period),
          balances: [await reportBalance(budget, 9, 'FIRST'), await reportBalance(budget, 9, 'SECOND')],
        })
        const before = await september()
        expect(before.panel.first.totalBudget).toBeGreaterThan(0)
        expect(before.panel.first.spent).toBe(50)

        await stop(budget)

        expect(await september()).toEqual(before)
      }),
  )

  it('the quincena in progress runs to its end and then stays; later ones are gone', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-20')
      await openMonth(budget, 11)
      await pause(budget)
      expect(await totals(budget, 10)).toEqual([700, 700])
      expect(await totals(budget, 11)).toEqual([0, 0])

      goTo('2026-11-05')
      expect(await totals(budget, 10)).toEqual([700, 700])
      expect(await historyTotals(budget, 10)).toEqual([700, 700])
      expect(await totals(budget, 11)).toEqual([0, 0])
    }))

  it('the time it was paused stays out', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-09-10')
      await pause(budget)
      goTo('2026-11-05')
      expect(await totals(budget, 9)).toEqual([700, 0])
      expect(await historyTotals(budget, 9)).toEqual([700])
      expect(await totals(budget, 10)).toEqual([0, 0])
      expect(await historyTotals(budget, 10)).toEqual([])
      expect(await totals(budget, 11)).toEqual([0, 0])
    }))

  it('pausing again after resuming keeps the periods of both runs and not the gap', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-09-10')
      await pause(budget)
      goTo('2026-10-20')
      await resume(budget)
      await pause(budget)
      goTo('2026-11-20')
      expect(await totals(budget, 9)).toEqual([700, 0])
      expect(await totals(budget, 10)).toEqual([0, 700])
      expect(await totals(budget, 11)).toEqual([0, 0])
      expect([await historyTotals(budget, 9), await historyTotals(budget, 10)]).toEqual([[700], [700]])
    }))

  it.each([
    ['PAUSE', undefined, 0],
    ['AMOUNTS', 450, 450],
  ] as const)('a one-quincena adjustment (%s) still applies to its closed quincena', (kind, total, expected) =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-09-10')
      await s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
        year: 2026,
        month: 9,
        period: 'FIRST',
        kind,
        total,
      })
      goTo('2026-10-20')
      await pause(budget)
      expect(await totals(budget, 9)).toEqual([expected, 700])
      expect(await historyTotals(budget, 9)).toEqual([expected, 700])
    }),
  )

  it.each([
    // Oct 15 to 17 from the closed week and Oct 18 to 24 from the one in progress.
    ['WEEKLY', '2026-10-25', 700 + (700 / 7) * 3],
    // Oct 15 to 20, a day each.
    ['DAILY', '2026-10-21', 700 * 6],
  ] as const)('%s: what closed inside the quincena in progress counts', (frequency, nextPeriod, expected) =>
    asActor(async () => {
      const budget = await createBudget(frequency)
      goTo('2026-10-20')
      await openMonth(budget, 10)
      await pause(budget)
      expect((await totals(budget, 10))[1]).toBeCloseTo(expected)
      goTo(nextPeriod)
      expect((await totals(budget, 10))[1]).toBeCloseTo(expected)
    }),
  )

  it('closed months nobody had opened are there after the pause', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-11-05')
      await pause(budget)
      expect([await totals(budget, 9), await totals(budget, 10)]).toEqual([[700, 700], [700, 700]])
    }))

  it('editing it while paused leaves its closed periods as they were', () =>
    asActor(async () => {
      const budget = await createBudget()
      goTo('2026-10-20')
      await pause(budget)
      goTo('2026-11-05')
      await s.budget.updateBudget(budget.id, budget.owner, {
        name: 'Casa',
        allocated_amount: 300,
        frequency: 'BIWEEKLY',
        recurrent: true,
        allocations: [{ wallet_id: null, category_id: budget.foodId, amount: 300 }],
      })
      expect([await totals(budget, 9), await totals(budget, 10)]).toEqual([[700, 700], [700, 700]])
      expect(await historyTotals(budget, 10)).toEqual([700, 700])
    }))

  it('a one-off budget cancelled midway leaves Panel until its last day passes, as in the history', () =>
    asActor(async () => {
      const budget = await createBudget('CUSTOM')
      goTo('2026-09-10')
      await openMonth(budget, 9)
      await pause(budget)
      expect(await totals(budget, 9)).toEqual([0, 0])
      expect(await historyTotals(budget, 9)).toEqual([])
      goTo('2026-09-21')
      const [first, second] = await totals(budget, 9)
      expect(first + second).toBeCloseTo(700)
      expect(await historyTotals(budget, 9)).toEqual([700])
    }))

  it('adjusts a paused budget only in a quincena that still shows it', () =>
    asActor(async () => {
      const oneOff = await createBudget('CUSTOM')
      const repeating = await createBudget()
      const adjust = (budget: TestBudget) =>
        s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
          year: 2026,
          month: 9,
          period: 'SECOND',
          kind: 'AMOUNTS',
          total: 100,
        })
      goTo('2026-09-10')
      await pause(repeating)
      goTo('2026-09-25')
      await pause(oneOff)
      await adjust(oneOff)
      expect((await totals(oneOff, 9))[1]).toBe(100)
      await expect(adjust(repeating)).rejects.toMatchObject({ code: 'BUDGET_INACTIVE' })
    }))
})
