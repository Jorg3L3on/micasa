import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { connectInMemoryMcp } from '@/lib/mcp/testing/in-memory-client'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * One quincena adjusted (MIC-43): "Activos" in Presupuestos, Claude's
 * `list_budgets`, Historial once it closes, and Panel give the same amount.
 * 15 to 30 December 2026 is 16 days: $800 is $50 a day.
 */
describe.skipIf(!DB_URL)('an adjusted budget on every screen (DB)', () => {
  type Frequency = 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'CUSTOM'
  type Ref = { year: number; month: number; period: 'FIRST' | 'SECOND' }
  type Services = {
    prisma: typeof import('@/lib/prisma').default
    runWithAuditActor: typeof import('@/lib/server/audit/audit-context').runWithAuditActor
    budget: typeof import('@/lib/finance/budget.service')
    adjustments: typeof import('@/lib/finance/budget-adjustment.service')
    lists: typeof import('@/lib/finance/budget-period-list.service')
    history: typeof import('@/lib/finance/budget-history.service')
    panel: typeof import('@/lib/finance/monthly-budget-panel.service')
    windows: typeof import('@/lib/finance/budget-period-windows')
    dates: typeof import('@/lib/calendar-dates')
    tools: typeof import('@/lib/mcp/tools/budgets')
  }
  let s: Services
  const userIds: number[] = []
  const asActor = <T>(fn: () => Promise<T>) =>
    s.runWithAuditActor({ source: 'SYSTEM', label: 'budget-adjusted-surfaces.db.test' }, fn)

  const DECEMBER: Ref = { year: 2026, month: 12, period: 'SECOND' }
  const JANUARY: Ref = { year: 2027, month: 1, period: 'FIRST' }

  /** 12:00 in Mexico City on `ymd`. */
  const goTo = (ymd: string) =>
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${ymd}T18:00:00.000Z`) })

  /** A budget created on Dec 1, with 30 spent on Dec 22. */
  const createBudget = async (frequency: Frequency, amount: number) => {
    goTo('2026-12-01')
    const user = await s.prisma.user.create({
      data: { name: 'Prueba Ajuste', email: `ajuste-${randomUUID()}@example.test`, password: 'x' },
    })
    userIds.push(user.id)
    const owner = { user_id: user.id, house_id: null }
    const fortnightIds: number[] = []
    for (const [year, month] of [[2026, 12], [2027, 1]]) {
      for (const period of ['FIRST', 'SECOND'] as const) {
        const bounds = s.windows.getCanonicalFortnightBounds(year, month, period)
        const row = await s.prisma.fortnight.create({
          data: { ...bounds, label: `${year}-${month}-${period}`, year, month, period, user_id: user.id },
        })
        fortnightIds.push(row.id)
      }
    }
    const food = await s.prisma.category.create({ data: { name: 'Despensa', user_id: user.id } })
    const { id } = await s.budget.createBudget('user', user.id, {
      name: 'Casa',
      allocated_amount: amount,
      frequency,
      recurrent: frequency !== 'CUSTOM',
      ...(frequency === 'CUSTOM' && { start_date: '2026-12-10', end_date: '2026-12-20' }),
      allocations: [{ wallet_id: null, category_id: food.id, amount }],
    })
    await testPool().query(`UPDATE "Budget" SET created_at = '2026-12-01 12:00:00' WHERE id = $1`, [id])
    await s.prisma.expense.create({
      data: {
        description: 'Gasto',
        amount: 30,
        is_paid: true,
        payment_date: s.dates.parseCalendarDate('2026-12-22'),
        category_id: food.id,
        user_id: user.id,
        fortnight_id: fortnightIds[1],
      },
    })
    const key = await s.prisma.apiKey.create({
      data: { user_id: user.id, name: 'Claude', key_prefix: randomUUID().slice(0, 16), key_hash: 'x', scopes: ['read'] },
    })
    await s.prisma.agentConnectionAllowedContext.create({
      data: { owner_type: 'USER', owner_id: user.id, api_key_id: key.id },
    })
    return { id, owner, userId: user.id, apiKeyId: key.id }
  }
  type TestBudget = Awaited<ReturnType<typeof createBudget>>

  const adjust = ({ id, owner }: TestBudget, ref: Ref, total: number) =>
    s.adjustments.setBudgetFortnightAdjustment(
      id,
      owner,
      total > 0 ? { ...ref, kind: 'AMOUNTS', total } : { ...ref, kind: 'PAUSE' },
    )

  const active = ({ owner }: TestBudget) => s.lists.listActivePeriods(owner, new Date())

  const claude = async (budget: TestBudget) => {
    const client = await connectInMemoryMcp(s.tools.registerBudgetTools, {
      authInfo: {
        token: 'micasa_prueba',
        clientId: `api-key:${budget.apiKeyId}`,
        scopes: ['read'],
        extra: {
          micasa_agent: {
            userId: budget.userId,
            scopes: ['read'],
            authSource: 'api_key',
            apiKeyId: budget.apiKeyId,
            rateLimitIdentity: budget.apiKeyId,
          },
        },
      },
    })
    try {
      const result = await client.callTool('list_budgets', { owner_type: 'user', owner_id: budget.userId })
      return (
        JSON.parse(result.content[0]!.text) as {
          budgets: Array<{
            allocated_amount: number
            normal_amount?: number
            remaining_amount: number
            allocations: Array<{ amount: number }>
          }>
        }
      ).budgets
    } finally {
      await client.close()
    }
  }

  const panelTotal = async ({ owner }: TestBudget, { year, month, period }: Ref) => {
    const { first, second } = await s.panel.getMonthlyBudgetPanel(owner, year, month)
    return (period === 'FIRST' ? first : second).totalBudget
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL!
    s = {
      prisma: (await import('@/lib/prisma')).default,
      runWithAuditActor: (await import('@/lib/server/audit/audit-context')).runWithAuditActor,
      budget: await import('@/lib/finance/budget.service'),
      adjustments: await import('@/lib/finance/budget-adjustment.service'),
      lists: await import('@/lib/finance/budget-period-list.service'),
      history: await import('@/lib/finance/budget-history.service'),
      panel: await import('@/lib/finance/monthly-budget-panel.service'),
      windows: await import('@/lib/finance/budget-period-windows'),
      dates: await import('@/lib/calendar-dates'),
      tools: await import('@/lib/mcp/tools/budgets'),
    }
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  afterAll(async () => {
    const pool = testPool()
    for (const table of ['ApiKey', 'Expense', 'BudgetFortnightAdjustment', 'Budget', 'Category', 'Fortnight']) {
      await pool.query(`DELETE FROM "${table}" WHERE user_id = ANY($1)`, [userIds])
    }
    await pool.query(`DELETE FROM "User" WHERE id = ANY($1)`, [userIds])
    await closeTestPool()
  })

  it.each([
    // frequency, normal, today, adjusted total, expected, first day of the period, month it closes in
    ['a week inside it', 'WEEKLY', 700, '2026-12-22', 800, 350, '2026-12-20', [2026, 12]],
    ['a day', 'DAILY', 100, '2026-12-22', 800, 50, '2026-12-22', [2026, 12]],
    ['a week that starts before it', 'WEEKLY', 700, '2026-12-16', 800, 2 * 100 + 5 * 50, '2026-12-13', [2026, 12]],
    ['a week that ends after it', 'WEEKLY', 700, '2026-12-28', 800, 4 * 50 + 3 * 100, '2026-12-27', [2027, 1]],
    ['a paused week', 'WEEKLY', 700, '2026-12-22', 0, 0, '2026-12-20', [2026, 12]],
    ['a paused day', 'DAILY', 100, '2026-12-22', 0, 0, '2026-12-22', [2026, 12]],
    ['a paused quincena, week that starts before it', 'WEEKLY', 700, '2026-12-16', 0, 200, '2026-12-13', [2026, 12]],
    ['a quincena', 'BIWEEKLY', 1600, '2026-12-22', 800, 800, '2026-12-15', [2026, 12]],
    ['a paused quincena', 'BIWEEKLY', 1600, '2026-12-22', 0, 0, '2026-12-15', [2026, 12]],
    // Dec 10 to 20, 100 a day: 5 days before the quincena, and 300 for the other 6.
    ['a one-time budget', 'CUSTOM', 1100, '2026-12-16', 300, 500 + 300, '2026-12-10', [2026, 12]],
  ] as const)('%s', (_case, frequency, normal, today, total, expected, start, [year, month]) =>
    asActor(async () => {
      const budget = await createBudget(frequency, normal)
      goTo(today)
      const [before] = await active(budget)
      expect(before).toMatchObject({ allocated_amount: normal, adjustment: null })
      expect((await claude(budget))[0]).not.toHaveProperty('normal_amount')

      await adjust(budget, DECEMBER, total)

      const [row, ...others] = await active(budget)
      expect(others).toEqual([])
      expect(row.start_date.slice(0, 10)).toBe(start)
      expect(row.allocated_amount).toBeCloseTo(expected)
      expect(row.allocations[0].amount).toBeCloseTo(expected)
      expect(row.remaining_amount).toBeCloseTo(Math.max(0, expected - row.spent_amount))
      expect(row).toMatchObject({
        template_amount: normal,
        adjustment: { kind: total > 0 ? 'AMOUNTS' : 'PAUSE', this_quincena: true },
      })
      const [tool] = await claude(budget)
      expect(tool).toMatchObject({
        allocated_amount: expected,
        normal_amount: normal,
        allocations: [{ amount: expected }],
      })
      expect(await panelTotal(budget, DECEMBER)).toBeCloseTo(total)

      goTo('2027-01-10')
      const closed = (await s.history.listHistoryPeriods(budget.owner, year, month))
        .flatMap((group) => group.periods)
        .find((period) => period.period_id === row.period_id)
      expect(closed?.allocated_amount).toBeCloseTo(expected)
      expect(closed?.template_amount).toBe(normal)
      expect(closed?.adjustment?.this_quincena).toBe(false)
    }),
  )

  it('the days of the quincena add up to what Panel shows, as they go by', () =>
    asActor(async () => {
      const budget = await createBudget('DAILY', 100)
      goTo('2026-12-15')
      await adjust(budget, DECEMBER, 800)
      let sum = 0
      for (let day = 15; day <= 30; day++) {
        goTo(`2026-12-${day}`)
        sum += (await active(budget))[0].allocated_amount
      }
      expect(sum).toBeCloseTo(await panelTotal(budget, DECEMBER))
    }))

  it('an adjustment of the next quincena changes only its days, and is not one to remove from this one', () =>
    asActor(async () => {
      const budget = await createBudget('WEEKLY', 700)
      goTo('2026-12-28')
      // Dec 31 to Jan 14 is 15 days: 750 is 50 a day.
      await adjust(budget, JANUARY, 750)
      const [week] = await active(budget)
      expect(week.allocated_amount).toBeCloseTo(4 * 100 + 3 * 50)
      expect(week.adjustment).toMatchObject({ kind: 'AMOUNTS', this_quincena: false })
      const [next] = await s.lists.listScheduledPeriods(budget.owner, new Date())
      expect(next.start_date.slice(0, 10)).toBe('2027-01-03')
      expect(next.allocated_amount).toBeCloseTo(350)
      expect(await panelTotal(budget, JANUARY)).toBeCloseTo(750)
    }))
})
