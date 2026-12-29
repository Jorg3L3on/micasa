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
    lists: typeof import('@/lib/finance/budget-period-list.service')
    history: typeof import('@/lib/finance/budget-history.service')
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

  /** The log is append-only, hence the replica role. */
  const editAuditLog = async (sql: string, params: unknown[]) => {
    const client = await testPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL session_replication_role = replica')
      await client.query(sql, params)
      await client.query('COMMIT')
    } finally {
      client.release()
    }
  }
  /** Dates the last pause or resume on the faked day: Postgres stamps the real one. */
  const dateLastPause = (budget: TestBudget) =>
    editAuditLog(
      `UPDATE "AuditLog" SET occurred_at = $1::timestamp WHERE id = (
         SELECT max(id) FROM "AuditLog"
         WHERE entity_type = 'Budget' AND entity_id = $2 AND 'active' = ANY(changed_fields))`,
      [`${s.dates.todayCalendarDate()} 12:00:00`, String(budget.id)],
    )
  const forgetChanges = (budget: TestBudget) =>
    editAuditLog(`DELETE FROM "AuditLog" WHERE entity_type = 'Budget' AND entity_id = $1`, [
      String(budget.id),
    ])
  const setActive = async (budget: TestBudget, active: boolean) => {
    await s.budget.setBudgetActive(budget.id, budget.owner, active)
    await dateLastPause(budget)
  }
  const pause = (budget: TestBudget) => setActive(budget, false)
  const resume = async (budget: TestBudget) => {
    await setActive(budget, true)
    // The service did this with the resume still dated on the real day.
    await s.periods.refreshFuturePeriodSnapshots(budget.id)
  }

  const openMonth = ({ owner }: TestBudget, month: number) =>
    s.panel.getMonthlyBudgetPanel(owner, 2026, month)

  /** What Panel gives each quincena of the month. */
  const totals = async (budget: TestBudget, month: number) => {
    const { first, second } = await openMonth(budget, month)
    return [first.totalBudget, second.totalBudget]
  }

  const history = async ({ owner }: TestBudget, month: number) =>
    (await s.history.listHistoryPeriods(owner, 2026, month)).flatMap((group) => group.periods)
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

  describe('one-time budget cancelled before its last day', () => {
    // Sep 3 to 20, 18 days: 12 in the 1ª quincena and 6 in the 2ª.
    const FIRST_SHARE = (700 * 12) / 18
    const spend = async (budget: TestBudget, ymd: string, amount: number) => {
      const fortnight = await s.prisma.fortnight.findFirstOrThrow({
        where: { ...budget.owner, year: 2026, month: 9 },
      })
      await s.prisma.expense.create({
        data: {
          fortnight_id: fortnight.id,
          description: 'Gasto',
          amount,
          is_paid: true,
          payment_date: s.dates.parseCalendarDate(ymd),
          category_id: budget.foodId,
          user_id: budget.owner.user_id,
        },
      })
    }
    const reserved = async (budget: TestBudget, month = 9) => {
      const { first, second } = await openMonth(budget, month)
      return [first.available, second.available]
    }

    it.each(WAYS)('%s it reserves nothing from that day and keeps what was spent', (_how, stop) =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        goTo('2026-09-12')
        expect((await reserved(budget))[0]).toBeCloseTo(FIRST_SHARE - 50)
        await stop(budget)
        // `deleteBudget` leaves the audit row on the real day: date it here too.
        await dateLastPause(budget)
        await spend(budget, '2026-09-13', 30)

        for (const today of ['2026-09-12', '2026-09-18', '2026-09-21', '2026-11-05']) {
          goTo(today)
          expect(await totals(budget, 9)).toEqual([50, 0])
          expect(await reserved(budget)).toEqual([0, 0])
          const [period, ...others] = await history(budget, 9)
          expect(others).toEqual([])
          expect(period).toMatchObject({
            allocated_amount: 50,
            spent_amount: 50,
            template_amount: 700,
            cancelled: true,
          })
          expect(period.end_date.slice(0, 10)).toBe('2026-09-12')
          const [group] = await s.periods.listBudgetPeriodExpensesByAllocation(
            period.period_id,
            budget.owner,
          )
          expect(group.expenses.map((expense) => expense.amount)).toEqual([50])
        }
      }),
    )

    it('keeps the quincena that had closed whole, in Panel, the balance and the history', () =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        await spend(budget, '2026-09-16', 40)
        goTo('2026-09-17')
        const before = await openMonth(budget, 9)
        const balance = await reportBalance(budget, 9, 'FIRST')
        expect(before.first.totalBudget).toBeCloseTo(FIRST_SHARE)

        await pause(budget)

        const after = await openMonth(budget, 9)
        expect(after.first).toEqual(before.first)
        expect(await reportBalance(budget, 9, 'FIRST')).toBe(balance)
        expect(after.second).toMatchObject({ totalBudget: 40, spent: 40, available: 0 })
        const [period] = await history(budget, 9)
        expect(period.allocated_amount).toBeCloseTo(FIRST_SHARE + 40)
        expect(period.spent_amount).toBe(90)
      }))

    it('keeps overspending visible', () =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        await spend(budget, '2026-09-11', 550)
        goTo('2026-09-12')
        await pause(budget)
        const { first } = await openMonth(budget, 9)
        expect(first.totalBudget).toBeCloseTo(FIRST_SHARE)
        expect(first).toMatchObject({ spent: 600, available: 0 })
        expect((await historyTotals(budget, 9))[0]).toBeCloseTo(FIRST_SHARE)
      }))

    it('is listed in the month it was cancelled, not the one it was going to end in', () =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        await testPool().query(`UPDATE "BudgetPeriod" SET end_date = '2026-11-20 12:00:00' WHERE budget_id = $1`, [budget.id])
        goTo('2026-10-10')
        await pause(budget)
        goTo('2026-12-01')
        expect(await totals(budget, 10)).toEqual([0, 0])
        expect(await totals(budget, 11)).toEqual([0, 0])
        expect(await history(budget, 11)).toEqual([])
        const september = await totals(budget, 9)
        const [period] = await history(budget, 10)
        // Sep 30 to Oct 10 had nothing spent, so only September counts.
        expect(period.allocated_amount).toBeCloseTo(september[0] + september[1])
      }))

    it('an adjustment of the quincena does not bring the reserve back, nor can one be added', () =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        const adjust = () =>
          s.adjustments.setBudgetFortnightAdjustment(budget.id, budget.owner, {
            year: 2026, month: 9, period: 'FIRST', kind: 'AMOUNTS', total: 300,
          })
        goTo('2026-09-12')
        await adjust()
        await pause(budget)
        expect(await totals(budget, 9)).toEqual([50, 0])
        expect(await reserved(budget)).toEqual([0, 0])
        expect(await historyTotals(budget, 9)).toEqual([50])
        await expect(adjust()).rejects.toMatchObject({ code: 'BUDGET_INACTIVE' })
      }))

    it('editing it afterwards does not change what it had; resuming in its dates does undo it', () =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        goTo('2026-09-17')
        await pause(budget)
        const cancelled = await totals(budget, 9)
        await s.budget.updateBudget(budget.id, budget.owner, {
          name: 'Casa',
          allocated_amount: 180,
          frequency: 'CUSTOM',
          recurrent: false,
          ...CUSTOM_DATES,
          allocations: [{ wallet_id: null, category_id: budget.foodId, amount: 180 }],
        })
        expect(await totals(budget, 9)).toEqual(cancelled)
        await resume(budget)
        goTo('2026-09-25')
        const [first, second] = await totals(budget, 9)
        expect([first, second].map(Math.round)).toEqual([120, 60])
        expect(await historyTotals(budget, 9)).toEqual([180])
      }))

    describe('and made to repeat later', () => {
      /** «Editar presupuesto» on the cancelled row of Historial, then «Reactivar». */
      const makeRepeat = async (budget: TestBudget, frequency: Frequency, amount = 700) => {
        await s.budget.updateBudget(budget.id, budget.owner, {
          name: 'Casa',
          allocated_amount: amount,
          frequency,
          recurrent: true,
          allocations: [{ wallet_id: null, category_id: budget.foodId, amount }],
        })
        await editAuditLog(
          `UPDATE "AuditLog" SET occurred_at = $1::timestamp
           WHERE entity_type = 'Budget' AND entity_id = $2
             AND occurred_at > timezone('America/Mexico_City', now()) - interval '1 day'`,
          [`${s.dates.todayCalendarDate()} 12:00:00`, String(budget.id)],
        )
      }
      const active = (budget: TestBudget) => s.lists.listActivePeriods(budget.owner, new Date())
      const saved = async (budget: TestBudget) => ({
        panel: await openMonth(budget, 9),
        balances: [await reportBalance(budget, 9, 'FIRST'), await reportBalance(budget, 9, 'SECOND')],
        history: (await history(budget, 9)).map((period) => ({ ...period, active: null })),
      })

      it.each(['DAILY', 'WEEKLY', 'BIWEEKLY'] as const)(
        '%s: a month that had closed stays as it was, before and after it comes back',
        (frequency) =>
          asActor(async () => {
            const budget = await createBudget('CUSTOM')
            goTo('2026-09-12')
            await pause(budget)
            goTo('2026-10-20')
            const before = await saved(budget)
            expect(before.panel.first).toMatchObject({ totalBudget: 50, spent: 50 })
            expect(before.history).toMatchObject([{ cancelled: true, frequency: 'CUSTOM', recurrent: false }])

            await makeRepeat(budget, frequency)
            expect(await saved(budget)).toEqual(before)
            await resume(budget)
            expect(await saved(budget)).toEqual(before)
            expect(await totals(budget, 10)).toEqual([0, expect.any(Number)])
            expect((await totals(budget, 10))[1]).toBeGreaterThan(0)

            // Later edits and pauses do not reach it either.
            goTo('2026-11-05')
            await makeRepeat(budget, frequency, 90)
            await pause(budget)
            expect(await saved(budget)).toEqual(before)
          }),
      )

      it.each([
        ['DAILY', '2026-09-17'],
        ['WEEKLY', '2026-09-13'],
        ['BIWEEKLY', '2026-09-15'],
      ] as const)(
        '%s: back before its old last day, the closed quincena and Historial stay and it starts over',
        (frequency, start) =>
          asActor(async () => {
            const budget = await createBudget('CUSTOM')
            await spend(budget, '2026-09-16', 40)
            goTo('2026-09-17')
            await pause(budget)
            const before = await saved(budget)
            expect(before.panel.first.totalBudget).toBeCloseTo(FIRST_SHARE)

            await makeRepeat(budget, frequency, 1400)
            expect(await active(budget)).toEqual([])
            expect(await saved(budget)).toEqual(before)
            await resume(budget)

            const expectKept = async () => {
              const after = await saved(budget)
              expect(after.panel.first).toEqual(before.panel.first)
              expect(after.balances[0]).toBe(before.balances[0])
              expect(after.history.filter((period) => period.cancelled)).toEqual(before.history)
              // Nothing spent counts twice.
              expect(after.panel.second.spent).toBe(40)
            }
            await expectKept()
            expect((await active(budget)).map((p) => [p.start_date.slice(0, 10), p.allocated_amount])).toEqual([
              [start, 1400],
            ])

            // Same-day edit of the amount, and later on.
            await makeRepeat(budget, frequency, 2800)
            await expectKept()
            goTo('2026-09-19')
            await makeRepeat(budget, frequency, 1400)
            await expectKept()
          }),
      )

      it('a quincena cancelled and back in the same quincena counts whole, with the new amount', () =>
        asActor(async () => {
          const budget = await createBudget('BIWEEKLY')
          await testPool().query(`UPDATE "Budget" SET recurrent = false WHERE id = $1`, [budget.id])
          await forgetChanges(budget)
          goTo('2026-09-10')
          await pause(budget)
          expect(await totals(budget, 9)).toEqual([50, 0])
          await makeRepeat(budget, 'BIWEEKLY', 900)
          expect(await totals(budget, 9)).toEqual([50, 0])
          await resume(budget)
          expect(await totals(budget, 9)).toEqual([900, 900])
          expect((await active(budget)).map((period) => period.allocated_amount)).toEqual([900])
        }))
    })

    it('without a known day (before the audit log) it stays out until its last day, as before', () =>
      asActor(async () => {
        const budget = await createBudget('CUSTOM')
        await testPool().query(`UPDATE "Budget" SET recurrent = true WHERE id = $1`, [budget.id])
        goTo('2026-09-10')
        await s.budget.setBudgetActive(budget.id, budget.owner, false)
        await forgetChanges(budget)
        await testPool().query(`UPDATE "Budget" SET recurrent = false WHERE id = $1`, [budget.id])
        await forgetChanges(budget)
        expect(await totals(budget, 9)).toEqual([0, 0])
        expect(await historyTotals(budget, 9)).toEqual([])
        goTo('2026-09-21')
        const [first, second] = await totals(budget, 9)
        expect(first + second).toBeCloseTo(700)
        expect(await historyTotals(budget, 9)).toEqual([700])
      }))
  })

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
