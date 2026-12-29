import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * Changing how often a budget repeats (MIC-28): the periods that already closed
 * keep their dates, amounts and allocations, and the new frequency applies from
 * the current period on. Runs the app's own services against a real Postgres.
 */
describe.skipIf(!DB_URL)('changing the frequency of a budget (DB)', () => {
  type Services = {
    prisma: typeof import('@/lib/prisma').default
    runWithAuditActor: typeof import('@/lib/server/audit/audit-context').runWithAuditActor
    budget: typeof import('@/lib/finance/budget.service')
    periods: typeof import('@/lib/finance/budget-period.service')
    lists: typeof import('@/lib/finance/budget-period-list.service')
    panel: typeof import('@/lib/finance/monthly-budget-panel.service')
    windows: typeof import('@/lib/finance/budget-period-windows')
    dates: typeof import('@/lib/calendar-dates')
  }
  type Frequency = 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'CUSTOM'
  type Dates = { start_date?: string; end_date?: string }
  let s: Services
  const userIds: number[] = []
  const asActor = <T>(fn: () => Promise<T>) =>
    s.runWithAuditActor({ source: 'SYSTEM', label: 'budget-frequency-change.db.test' }, fn)

  const MONTHS = [9, 10, 11]

  /** 12:00 in Mexico City on `ymd`. */
  const goTo = (ymd: string) =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${ymd}T18:00:00.000Z`) })

  /** The database clock is not faked: date the newest audit row of the budget by hand. */
  const dateLastChange = async (budgetId: number, ymd: string) => {
    const client = await testPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(`SET LOCAL session_replication_role = replica`)
      await client.query(
        `UPDATE "AuditLog" SET occurred_at = $2::timestamp WHERE id = (
           SELECT max(id) FROM "AuditLog"
            WHERE entity_type = 'Budget' AND entity_id = $1
              AND changed_fields && ARRAY['active', 'recurrent', 'frequency'])`,
        [String(budgetId), `${ymd} 12:00:00`],
      )
      await client.query('COMMIT')
    } finally {
      client.release()
    }
  }

  const createBudgetOn = async (ymd: string, frequency: Frequency, dates: Dates = {}) => {
    goTo(ymd)
    const user = await s.prisma.user.create({
      data: { name: 'Prueba Frecuencia', email: `frecuencia-${randomUUID()}@example.test`, password: 'x' },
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
    const budget = await s.budget.createBudget('user', user.id, {
      name: 'Despensa',
      allocated_amount: 700,
      frequency,
      recurrent: true,
      ...dates,
      allocations: [{ wallet_id: null, category_id: food.id, amount: 700 }],
    })
    await testPool().query(`UPDATE "Budget" SET created_at = $2::timestamp WHERE id = $1`, [
      budget.id,
      `${ymd} 12:00:00`,
    ])
    return {
      id: budget.id,
      owner: { user_id: user.id, house_id: null },
      foodId: food.id,
      transportId: transport.id,
    }
  }

  type TestBudget = Awaited<ReturnType<typeof createBudgetOn>>

  const changeOn = async (
    ymd: string,
    budget: TestBudget,
    frequency: Frequency,
    { amount = 700, categoryId = budget.foodId, ...dates }: Dates & { amount?: number; categoryId?: number } = {},
  ) => {
    goTo(ymd)
    await s.budget.updateBudget(budget.id, budget.owner, {
      name: 'Despensa',
      allocated_amount: amount,
      frequency,
      recurrent: true,
      ...dates,
      allocations: [{ wallet_id: null, category_id: categoryId, amount }],
    })
    await dateLastChange(budget.id, ymd)
  }

  const openMonth = ({ owner }: TestBudget, month: number) =>
    s.panel.getMonthlyBudgetPanel(owner, 2026, month)

  const openEverything = async (budget: TestBudget) => {
    await s.lists.listActivePeriods(budget.owner, new Date())
    for (const month of MONTHS) await openMonth(budget, month)
  }

  const totals = async (budget: TestBudget, month: number) => {
    const panel = await openMonth(budget, month)
    return [panel.first.totalBudget, panel.second.totalBudget].map((total) => Math.round(total * 100) / 100)
  }

  const storedPeriods = async (budget: TestBudget) => {
    const rows = await s.prisma.budgetPeriod.findMany({
      where: { budget_id: budget.id },
      include: { snapshot: { include: { allocations: true } } },
      orderBy: [{ start_date: 'asc' }, { id: 'asc' }],
    })
    return rows.map((row) => ({
      id: row.id,
      start: s.dates.formatCalendarDate(row.start_date),
      end: s.dates.formatCalendarDate(row.end_date),
      amount: Number(row.snapshot?.total_amount),
      allocations: row.snapshot?.allocations.map((a) => [a.category_id, Number(a.allocated_amount)]),
    }))
  }

  const spend = async (budget: TestBudget, categoryId: number, ymd: string, amount: number) => {
    const day = s.dates.parseCalendarDate(ymd)
    const fortnight = await s.prisma.fortnight.findFirstOrThrow({
      where: { ...budget.owner, start_date: { lte: day }, end_date: { gte: day } },
    })
    await s.prisma.expense.create({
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
      periods: await import('@/lib/finance/budget-period.service'),
      lists: await import('@/lib/finance/budget-period-list.service'),
      panel: await import('@/lib/finance/monthly-budget-panel.service'),
      windows: await import('@/lib/finance/budget-period-windows'),
      dates: await import('@/lib/calendar-dates'),
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  afterAll(async () => {
    const pool = testPool()
    for (const table of ['Expense', 'Budget', 'Category', 'Fortnight']) {
      await pool.query(`DELETE FROM "${table}" WHERE user_id = ANY($1)`, [userIds])
    }
    await pool.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds])
    await closeTestPool()
  })

  const FREQUENCIES: Frequency[] = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'CUSTOM']
  const pairs = FREQUENCIES.flatMap((from) =>
    FREQUENCIES.filter((to) => to !== from).map((to) => [from, to] as const),
  )
  const CUSTOM_BEFORE = { start_date: '2026-09-03', end_date: '2026-09-20' }
  const CUSTOM_AFTER = { start_date: '2026-10-20', end_date: '2026-11-05' }
  /** The period of each frequency that contains Tuesday Oct 20. */
  const CURRENT = {
    DAILY: ['2026-10-20', '2026-10-20'],
    WEEKLY: ['2026-10-18', '2026-10-24'],
    BIWEEKLY: ['2026-10-15', '2026-10-30'],
    CUSTOM: ['2026-10-20', '2026-11-05'],
  }

  it.each(pairs)('%s to %s keeps the closed periods as they were', (from, to) =>
    asActor(async () => {
      const budget = await createBudgetOn('2026-09-02', from, from === 'CUSTOM' ? CUSTOM_BEFORE : {})
      await spend(budget, budget.foodId, '2026-09-10', 50)
      goTo('2026-10-20')
      await openEverything(budget)
      const closed = (await storedPeriods(budget)).filter((period) => period.end < '2026-10-20')
      const september = await openMonth(budget, 9)
      const [octoberFirst] = await totals(budget, 10)
      expect(closed.length).toBeGreaterThan(0)

      await changeOn('2026-10-20', budget, to, {
        amount: 300,
        categoryId: budget.transportId,
        ...(to === 'CUSTOM' ? CUSTOM_AFTER : {}),
      })
      await openEverything(budget)
      await openEverything(budget)

      const after = await storedPeriods(budget)
      expect(after.filter((period) => period.end < '2026-10-20')).toEqual(closed)
      const started = after.filter((period) => period.end >= '2026-10-20')
      expect([started[0].start, started[0].end]).toEqual(CURRENT[to])
      expect(started.every((period) => period.amount === 300)).toBe(true)
      expect(new Set(after.map((period) => `${period.start} ${period.end}`)).size).toBe(after.length)

      const reopened = await openMonth(budget, 9)
      for (const quincena of ['first', 'second'] as const) {
        expect(reopened[quincena].totalBudget).toBeCloseTo(september[quincena].totalBudget)
        expect(reopened[quincena].spent).toBe(september[quincena].spent)
        expect(reopened[quincena].available).toBeCloseTo(september[quincena].available)
        expect(reopened[quincena].allocations.map((a) => [a.categoryId, a.budgeted])).toEqual(
          september[quincena].allocations.map((a) => [a.categoryId, a.budgeted]),
        )
      }
      expect((await totals(budget, 10))[0]).toBeCloseTo(octoberFirst)
    }),
  )

  // The quincena in progress counts each day once: the new period wins there.
  it.each([
    ['DAILY', 'BIWEEKLY', 300],
    ['WEEKLY', 'BIWEEKLY', 300],
    // Oct 15 to 17 as days of 700, then weeks of 300.
    ['DAILY', 'WEEKLY', 700 * 3 + (300 / 7) * 13],
    // The quincena in progress is replaced; its days before the week are left out.
    ['BIWEEKLY', 'WEEKLY', (300 / 7) * 13],
    ['BIWEEKLY', 'DAILY', 300 * 11],
  ] as const)('%s to %s does not count a day of the current quincena twice', (from, to, expected) =>
    asActor(async () => {
      const budget = await createBudgetOn('2026-09-02', from)
      goTo('2026-10-20')
      await openEverything(budget)
      await changeOn('2026-10-20', budget, to, { amount: 300 })
      await spend(budget, budget.foodId, '2026-10-19', 40)
      await openEverything(budget)
      const { second } = await openMonth(budget, 10)
      expect(second.totalBudget).toBeCloseTo(expected)
      expect(second.spent).toBe(from === 'BIWEEKLY' && to === 'DAILY' ? 0 : 40)
    }),
  )

  // Oct 31 starts the 1ª of November, inside the week that began on Oct 25.
  // Oct 15 starts the 2ª of October, inside the week that began on Oct 11.
  it.each([
    ['BIWEEKLY', '2026-10-31', 1],
    ['DAILY', '2026-10-15', 0],
  ] as const)('%s to WEEKLY on %s leaves the quincena that just closed alone', (from, day, quincena) =>
    asActor(async () => {
      const budget = await createBudgetOn('2026-09-02', from)
      goTo(day)
      await openEverything(budget)
      const before = await totals(budget, 10)
      await changeOn(day, budget, 'WEEKLY')
      await openEverything(budget)
      expect((await totals(budget, 10))[quincena]).toBeCloseTo(before[quincena])
    }),
  )

  it.each(pairs.filter(([from]) => from !== 'CUSTOM'))(
    '%s to %s fills the closed months nobody had opened with the old frequency',
    (from, to) =>
      asActor(async () => {
        const [opened, unopened] = [
          await createBudgetOn('2026-09-02', from),
          await createBudgetOn('2026-09-02', from),
        ]
        goTo('2026-10-20')
        await openEverything(opened)
        for (const budget of [opened, unopened]) {
          await changeOn('2026-10-20', budget, to, { amount: 300, ...(to === 'CUSTOM' ? CUSTOM_AFTER : {}) })
          await openEverything(budget)
        }
        const days = async (budget: TestBudget) =>
          (await storedPeriods(budget)).map(({ start, end, amount }) => [start, end, amount])
        expect(await days(unopened)).toEqual(await days(opened))
      }),
  )

  it('keeps every closed period after changing twice', () =>
    asActor(async () => {
      const budget = await createBudgetOn('2026-09-02', 'BIWEEKLY')
      await changeOn('2026-10-06', budget, 'WEEKLY')
      goTo('2026-10-20')
      await openEverything(budget)
      const closed = (await storedPeriods(budget)).filter((period) => period.end < '2026-10-20')
      await changeOn('2026-10-20', budget, 'DAILY')
      await openEverything(budget)
      const after = (await storedPeriods(budget)).filter((period) => period.end < '2026-10-20')
      expect(after).toEqual(closed)
      expect(await totals(budget, 9)).toEqual([700, 700])
    }))

  it('a change made while paused applies from the day the budget resumes', () =>
    asActor(async () => {
      const budget = await createBudgetOn('2026-09-02', 'BIWEEKLY')
      goTo('2026-09-20')
      await openEverything(budget)
      await s.budget.setBudgetActive(budget.id, budget.owner, false)
      await dateLastChange(budget.id, '2026-09-20')
      const closed = await storedPeriods(budget)
      await changeOn('2026-09-22', budget, 'WEEKLY', { amount: 300 })
      goTo('2026-10-20')
      await s.budget.setBudgetActive(budget.id, budget.owner, true)
      await dateLastChange(budget.id, '2026-10-20')
      await openEverything(budget)
      const after = await storedPeriods(budget)
      expect(after.slice(0, 2).map(({ id, start, end }) => [id, start, end])).toEqual(
        closed.map(({ id, start, end }) => [id, start, end]),
      )
      expect(after[2].start).toBe('2026-10-18')
    }))
})
