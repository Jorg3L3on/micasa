import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * A new budget starts at the current period (MIC-24): opening Presupuestos, the
 * Panel of this month or a past month never adds a period that ended before the
 * budget was created. Runs the app's own services against a real Postgres.
 */
describe.skipIf(!DB_URL)('first period of a new budget (DB)', () => {
  type Services = {
    prisma: typeof import('@/lib/prisma').default
    runWithAuditActor: typeof import('@/lib/server/audit/audit-context').runWithAuditActor
    budget: typeof import('@/lib/finance/budget.service')
    periods: typeof import('@/lib/finance/budget-period.service')
    panel: typeof import('@/lib/finance/monthly-budget-panel.service')
    windows: typeof import('@/lib/finance/budget-period-windows')
    dates: typeof import('@/lib/calendar-dates')
  }
  type Frequency = 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'CUSTOM'
  type Month = [year: number, month: number]
  let s: Services
  const userIds: number[] = []
  const asActor = <T>(fn: () => Promise<T>) =>
    s.runWithAuditActor({ source: 'SYSTEM', label: 'budget-first-period.db.test' }, fn)

  const MONTHS: Month[] = [[2026, 9], [2026, 10], [2026, 11]]

  /** Its own user, with September to November planned and one category. */
  const createOwner = async () => {
    const user = await s.prisma.user.create({
      data: { name: 'Prueba Inicio', email: `inicio-${randomUUID()}@example.test`, password: 'x' },
    })
    userIds.push(user.id)
    for (const [year, month] of MONTHS) {
      for (const period of ['FIRST', 'SECOND'] as const) {
        const bounds = s.windows.getCanonicalFortnightBounds(year, month, period)
        await s.prisma.fortnight.create({
          data: { ...bounds, label: `${year}-${month}-${period}`, year, month, period, user_id: user.id },
        })
      }
    }
    const category = await s.prisma.category.create({ data: { name: 'Despensa', user_id: user.id } })
    return { userId: user.id, categoryId: category.id, owner: { user_id: user.id, house_id: null } }
  }

  /** Creates the budget as if it were 21:00 in Mexico City on `ymd`. */
  const createOn = async (
    ymd: string,
    frequency: Frequency,
    dates: { start_date?: string; end_date?: string } = {},
  ) => {
    const now = new Date(`${s.dates.addCalendarDays(ymd, 1)}T03:00:00.000Z`)
    vi.useFakeTimers({ toFake: ['Date'], now })
    const { userId, categoryId, owner } = await createOwner()
    const budget = await s.budget.createBudget('user', userId, {
      name: 'Despensa',
      allocated_amount: 700,
      frequency,
      recurrent: true,
      ...dates,
      allocations: [{ wallet_id: null, category_id: categoryId, amount: 700 }],
    })
    // The database clock is not faked; store the Mexico City wall clock it would write.
    await testPool().query(`UPDATE "Budget" SET created_at = $2::timestamp WHERE id = $1`, [
      budget.id,
      `${ymd} 21:00:00`,
    ])
    return { budgetId: budget.id, owner }
  }

  const openEverything = async (owner: { user_id: number; house_id: null }) => {
    await s.periods.listActivePeriods(owner, new Date())
    for (const [year, month] of MONTHS) await s.panel.getMonthlyBudgetPanel(owner, year, month)
  }

  const storedDays = async (budgetId: number) => {
    const rows = await s.prisma.budgetPeriod.findMany({
      where: { budget_id: budgetId },
      orderBy: { start_date: 'asc' },
    })
    return rows.map((row) => [
      s.dates.formatCalendarDate(row.start_date),
      s.dates.formatCalendarDate(row.end_date),
    ])
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL!
    s = {
      prisma: (await import('@/lib/prisma')).default,
      runWithAuditActor: (await import('@/lib/server/audit/audit-context')).runWithAuditActor,
      budget: await import('@/lib/finance/budget.service'),
      periods: await import('@/lib/finance/budget-period.service'),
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
    for (const table of ['Budget', 'Category', 'Fortnight']) {
      await pool.query(`DELETE FROM "${table}" WHERE user_id = ANY($1)`, [userIds])
    }
    await pool.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds])
    await closeTestPool()
  })

  // Tuesday Oct 20 is mid 2ª quincena. Saturday Oct 31 already belongs to the
  // 1ª of November, and is the last day of its Sunday-to-Saturday week.
  it.each([
    ['BIWEEKLY', '2026-10-20', ['2026-10-15', '2026-10-30']],
    ['WEEKLY', '2026-10-20', ['2026-10-18', '2026-10-24']],
    ['DAILY', '2026-10-20', ['2026-10-20', '2026-10-20']],
    ['BIWEEKLY', '2026-10-31', ['2026-10-31', '2026-11-14']],
    ['WEEKLY', '2026-10-31', ['2026-10-25', '2026-10-31']],
    ['DAILY', '2026-10-31', ['2026-10-31', '2026-10-31']],
  ] as const)('%s created on %s starts at the period that contains that day', (frequency, day, first) =>
    asActor(async () => {
      const { budgetId, owner } = await createOn(day, frequency)
      await openEverything(owner)
      expect((await storedDays(budgetId))[0]).toEqual(first)
    }),
  )

  it.each([
    ['2026-10-31', '2026-11-20'],
    ['2026-10-05', '2026-10-25'],
  ])('CUSTOM keeps the dates the user picked (%s to %s)', (start_date, end_date) =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-20', 'CUSTOM', { start_date, end_date })
      await openEverything(owner)
      expect(await storedDays(budgetId)).toEqual([[start_date, end_date]])
    }),
  )

  it('shows nothing in the quincena that closed before the budget existed', () =>
    asActor(async () => {
      const { owner } = await createOn('2026-10-20', 'BIWEEKLY')
      const october = await s.panel.getMonthlyBudgetPanel(owner, 2026, 10)
      expect(october.first.totalBudget).toBe(0)
      expect(october.second.totalBudget).toBe(700)
    }))

  it('keeps past periods an existing budget already has', () =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-20', 'BIWEEKLY')
      const past = s.windows.getCanonicalFortnightBounds(2026, 10, 'FIRST')
      await s.prisma.budgetPeriod.create({ data: { budget_id: budgetId, ...past } })
      await openEverything(owner)
      expect((await storedDays(budgetId))[0]).toEqual(['2026-09-30', '2026-10-14'])
    }))
})
