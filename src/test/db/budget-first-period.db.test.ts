import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * A new budget starts at the current period (MIC-24): opening Presupuestos, the
 * Panel of this month or a past month never adds a period that ended before the
 * budget was created. From there it has every period, whatever other budgets the
 * owner has (MIC-27). Runs the app's own services against a real Postgres.
 */
describe.skipIf(!DB_URL)('periods of a new budget (DB)', () => {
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

  type Owner = Awaited<ReturnType<typeof createOwner>>

  /** Creates the budget as if it were 21:00 in Mexico City on `ymd`. */
  const createOn = async (
    ymd: string,
    frequency: Frequency,
    options: { start_date?: string; end_date?: string; recurrent?: boolean } = {},
    existing?: Owner,
  ) => {
    const now = new Date(`${s.dates.addCalendarDays(ymd, 1)}T03:00:00.000Z`)
    vi.useFakeTimers({ toFake: ['Date'], now })
    const ownerData = existing ?? (await createOwner())
    const { userId, categoryId, owner } = ownerData
    const budget = await s.budget.createBudget('user', userId, {
      name: 'Despensa',
      allocated_amount: 700,
      frequency,
      recurrent: true,
      ...options,
      allocations: [{ wallet_id: null, category_id: categoryId, amount: 700 }],
    })
    // The database clock is not faked; store the Mexico City wall clock it would write.
    await testPool().query(`UPDATE "Budget" SET created_at = $2::timestamp WHERE id = $1`, [
      budget.id,
      `${ymd} 21:00:00`,
    ])
    return { budgetId: budget.id, owner, ownerData }
  }

  const openEverything = async (owner: { user_id: number; house_id: null }) => {
    await s.lists.listActivePeriods(owner, new Date())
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

  const daysBetween = (from: string, to: string, step = 1) => {
    const out: string[][] = []
    for (let day = from; day <= to; day = s.dates.addCalendarDays(day, step)) {
      out.push([day, s.dates.addCalendarDays(day, step - 1)])
    }
    return out
  }

  /** 12:00 in Mexico City on `ymd`. */
  const goTo = (ymd: string) =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${ymd}T18:00:00.000Z`) })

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

  it('DAILY has every day since it was created', () =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-20', 'DAILY')
      await openEverything(owner)
      expect(await storedDays(budgetId)).toEqual(daysBetween('2026-10-20', '2026-11-29'))
      const october = await s.panel.getMonthlyBudgetPanel(owner, 2026, 10)
      expect(october.first.totalBudget).toBe(0)
      expect(october.second.totalBudget).toBeCloseTo(700 * 11)
      const november = await s.panel.getMonthlyBudgetPanel(owner, 2026, 11)
      expect(november.first.totalBudget).toBeCloseTo(700 * 15)
      expect(november.second.totalBudget).toBeCloseTo(700 * 15)
    }))

  // Oct 1: the week of Oct 4 is in the same quincena. Oct 20: the weeks of the
  // 2ª of November come after the next quincena.
  it.each([
    ['2026-10-01', '2026-09-27'],
    ['2026-10-20', '2026-10-18'],
  ])('WEEKLY created on %s has every week since then', (day, firstWeek) =>
    asActor(async () => {
      const { budgetId, owner } = await createOn(day, 'WEEKLY')
      await openEverything(owner)
      expect(await storedDays(budgetId)).toEqual(daysBetween(firstWeek, '2026-11-29', 7))
      const november = await s.panel.getMonthlyBudgetPanel(owner, 2026, 11)
      expect(november.first.totalBudget).toBeCloseTo(100 * 15)
      expect(november.second.totalBudget).toBeCloseTo(100 * 15)
    }),
  )

  it.each(['DAILY', 'WEEKLY'] as const)(
    'another budget with periods in the month does not block a %s one',
    (frequency) =>
      asActor(async () => {
        const other = await createOn('2026-10-05', 'BIWEEKLY')
        const { budgetId, owner } = await createOn('2026-10-05', frequency, {}, other.ownerData)
        await openEverything(owner)
        const november = await s.panel.getMonthlyBudgetPanel(owner, 2026, 11)
        const total = november.first.budgets.find((b) => b.budgetId === budgetId)?.total
        expect(total).toBeCloseTo(frequency === 'DAILY' ? 700 * 15 : 100 * 15)
        expect(november.first.budgets.find((b) => b.budgetId === other.budgetId)?.total).toBe(700)
      }),
  )

  it.each([
    ['BIWEEKLY', ['2026-09-30', '2026-10-14']],
    ['WEEKLY', ['2026-10-04', '2026-10-10']],
    ['DAILY', ['2026-10-05', '2026-10-05']],
  ] as const)('%s that does not repeat keeps its only period', (frequency, only) =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-05', frequency, { recurrent: false })
      await openEverything(owner)
      goTo('2026-11-20')
      await openEverything(owner)
      expect(await storedDays(budgetId)).toEqual([only])
    }),
  )

  it('realigns the only period of a BIWEEKLY that does not repeat, without losing it', () =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-05', 'BIWEEKLY', { recurrent: false })
      await s.prisma.budgetPeriod.updateMany({
        where: { budget_id: budgetId },
        data: {
          start_date: s.dates.parseCalendarDate('2026-10-01'),
          end_date: s.dates.parseCalendarDate('2026-10-15'),
        },
      })
      await openEverything(owner)
      expect(await storedDays(budgetId)).toEqual([['2026-09-30', '2026-10-14']])
    }))

  // Oct 31 belongs to the 1ª of November.
  it.each(['DAILY', 'BIWEEKLY'] as const)(
    'Presupuestos shows a %s budget on the last day of the month',
    (frequency) =>
      asActor(async () => {
        const { budgetId, owner } = await createOn('2026-09-05', frequency)
        goTo('2026-10-31')
        const active = await s.lists.listActivePeriods(owner, new Date())
        expect(active.map((p) => p.budget_id)).toEqual([budgetId])
      }),
  )

  /** Pauses and resumes as the app does, but on past days (the log is append-only). */
  const pauseBetween = async (budgetId: number, paused: string, resumed: string, start: string) => {
    const client = await testPool().connect()
    try {
      await client.query('BEGIN')
      await client.query(`SET LOCAL session_replication_role = replica`)
      const log = (at: string, before: object, after: object) =>
        client.query(
          `INSERT INTO "AuditLog" (occurred_at, txid, source, entity_type, entity_id, action, changed_fields, before, after)
           VALUES ($1::timestamp, 1, 'SYSTEM', 'Budget', $2, 'UPDATE', $3, $4, $5)`,
          [`${at} 12:00:00`, String(budgetId), Object.keys(after), before, after],
        )
      await log(paused, { active: true }, { active: false })
      await log(
        resumed,
        { active: false, start_date: `${paused}T06:00:00` },
        { active: true, start_date: `${start}T06:00:00` },
      )
      await client.query('COMMIT')
    } finally {
      client.release()
    }
  }

  it.each([
    ['WEEKLY', '2026-10-18', ['2026-09-20', '2026-09-26']],
    ['DAILY', '2026-10-20', ['2026-09-22', '2026-09-22']],
    ['BIWEEKLY', '2026-10-15', ['2026-09-15', '2026-09-29']],
  ] as const)('%s stays empty for the time it was paused', (frequency, start, lastBefore) =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-09-02', frequency)
      await s.panel.getMonthlyBudgetPanel(owner, 2026, 9)
      goTo('2026-09-22')
      await s.periods.deleteFuturePeriods(budgetId)
      await pauseBetween(budgetId, '2026-09-22', '2026-10-20', start)
      goTo('2026-10-20')
      await openEverything(owner)
      const starts = (await storedDays(budgetId)).map(([day]) => day)
      const resumedAt = starts.findIndex((day) => day > '2026-09-22')
      expect(starts[resumedAt]).toBe(start)
      expect((await storedDays(budgetId))[resumedAt - 1]).toEqual(lastBefore)
    }),
  )

  it('changing to DAILY does not add days to the quincenas before the change', () =>
    asActor(async () => {
      const { budgetId, owner, ownerData } = await createOn('2026-09-02', 'BIWEEKLY')
      await openEverything(owner)
      goTo('2026-10-20')
      await s.budget.updateBudget(budgetId, owner, {
        name: 'Despensa',
        allocated_amount: 700,
        frequency: 'DAILY',
        recurrent: true,
        allocations: [{ wallet_id: null, category_id: ownerData.categoryId, amount: 700 }],
      })
      await openEverything(owner)
      const september = await s.panel.getMonthlyBudgetPanel(owner, 2026, 9)
      expect([september.first.totalBudget, september.second.totalBudget]).toEqual([700, 700])
      const october = await s.panel.getMonthlyBudgetPanel(owner, 2026, 10)
      expect(october.second.totalBudget).toBeCloseTo(700 * 11)
    }))

  it('two loads at once do not create a period twice', () =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-20', 'DAILY')
      // Open the connections first, so the loads really overlap.
      const loads = Array.from({ length: 6 })
      await Promise.all(loads.map(() => s.prisma.$queryRaw`SELECT 1 FROM pg_sleep(0.05)`))
      await Promise.all(loads.map(() => s.periods.generatePeriodsForMonth(2026, 10, owner)))
      expect(await storedDays(budgetId)).toEqual(daysBetween('2026-10-20', '2026-10-30'))
    }))

  it('keeps the amounts of the budget in the periods it fills in', () =>
    asActor(async () => {
      const { budgetId, owner } = await createOn('2026-10-20', 'DAILY')
      await openEverything(owner)
      goTo('2026-10-25')
      const [today] = await s.lists.listActivePeriods(owner, new Date())
      expect(today).toMatchObject({ budget_id: budgetId, allocated_amount: 700 })
      const snapshots = await s.prisma.budgetPeriodSnapshot.findMany({
        where: { budget_period: { budget_id: budgetId } },
        include: { allocations: true },
      })
      expect(snapshots).toHaveLength(41)
      expect(snapshots.every((row) => Number(row.allocations[0]?.allocated_amount) === 700)).toBe(true)
    }))
})
