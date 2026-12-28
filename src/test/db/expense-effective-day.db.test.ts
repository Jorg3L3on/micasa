import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/**
 * An expense without `payment_date` belongs to the Mexico City day it was created.
 * `created_at` holds that wall clock, so every list, total and SQL filter must place
 * the row on the same day, also between 00:00 and 05:59.
 */
describe.skipIf(!DB_URL)('expense without payment_date (DB)', () => {
  const DAY = '2024-03-10'
  const DAY_BEFORE = '2024-03-09'
  const DAY_AFTER = '2024-03-11'
  /** Wall clocks on DAY, plus the neighbours just outside it. */
  const ON_DAY = ['00:00:00.000', '02:00:00.000', '05:59:59.999', '06:00:00.000', '12:00:00.000', '23:59:59.999']
  let owner: { user_id: number; house_id: null }
  let cash: number
  let card: number

  beforeAll(async () => {
    const prisma = (await import('@/lib/prisma')).default
    const { runWithAuditActor } = await import('@/lib/server/audit/audit-context')
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const user = await prisma.user.create({
        data: { name: 'dia', email: `dia-${randomUUID()}@example.test`, password: 'x' },
      })
      owner = { user_id: user.id, house_id: null }
      const fortnight = await prisma.fortnight.create({
        data: { user_id: user.id, month: 3, year: 2024, period: 'FIRST', label: 'Q1', start_date: new Date(0), end_date: new Date(0) },
      })
      cash = (await prisma.wallet.create({ data: { user_id: user.id, name: 'Oro', type: 'CASH' } })).id
      card = (
        await prisma.wallet.create({
          data: { user_id: user.id, name: 'TC', type: 'CREDIT_CARD', cutoff_day: 20, due_day: 5, credit_limit: 9000, amount: 100 },
        })
      ).id
      const stamps = [`${DAY_BEFORE} 23:59:59.999`, ...ON_DAY.map((time) => `${DAY} ${time}`), `${DAY_AFTER} 00:00:00.000`]
      for (const wallet_id of [cash, card]) {
        for (const stamp of stamps) {
          const { id } = await prisma.expense.create({
            data: { user_id: user.id, fortnight_id: fortnight.id, wallet_id, description: stamp, amount: 1, is_paid: true },
          })
          // The stored wall clock, exactly as the column default writes it.
          const client = await testPool().connect()
          try {
            await client.query('BEGIN')
            await client.query(`SELECT set_config('micasa.audit_actor', '{"v":1,"source":"SYSTEM","label":"test setup"}', true)`)
            await client.query(`UPDATE "Expense" SET created_at = $1::timestamp WHERE id = $2`, [stamp, id])
            await client.query('COMMIT')
          } finally {
            client.release()
          }
        }
      }
    })
  })

  afterAll(closeTestPool)

  const onDay = ON_DAY.map((time) => `${DAY} ${time}`).sort()
  const dayOf = (description: string) => description.slice(0, 10)

  it('wallet movements: the day filter and the shown day agree', async () => {
    const { listWalletMovements } = await import('@/lib/finance/wallet-movements')
    const rows = await listWalletMovements(cash, owner, DAY, DAY)
    expect(rows.map((row) => row.description).sort()).toEqual(onDay)
    expect(new Set(rows.map((row) => row.date))).toEqual(new Set([DAY]))
  })

  it('expense list: rows and totals cover the same day', async () => {
    const { listExpensesWithTotals } = await import('@/lib/finance/expense-list.service')
    const result = await listExpensesWithTotals(owner, { from: DAY, to: DAY, walletId: cash }, { limit: 50, offset: 0 })
    expect(result.expenses.map((row) => row.description).sort()).toEqual(onDay)
    expect(result.totals.by_wallet).toEqual({ Oro: ON_DAY.length })
  })

  it('transactions page and planner list show the stored day', async () => {
    const { listTransactionsPage } = await import('@/lib/finance/transactions-page.service')
    const { listPlanningTransactions } = await import('@/lib/finance/planning-transactions.service')
    const { transactionsPageQuerySchema } = await import('@/schemas/transactions-page.schema')
    const page = await listTransactionsPage(owner, transactionsPageQuerySchema.parse({}))
    const planner = await listPlanningTransactions({ ownerFilter: owner, isPaid: true, excludeCreditInstallment: false })
    for (const rows of [page.rows, planner]) {
      expect(rows).toHaveLength((ON_DAY.length + 2) * 2)
      expect(rows.map((row) => row.date)).toEqual(rows.map((row) => dayOf(row.description)))
    }
  })

  it('card ledger: the SQL range and the returned instant follow the stored day', async () => {
    const { loadCreditCardActivityLedger } = await import('@/lib/finance/credit-card-statement.service')
    const { endOfCalendarDay, formatCalendarDate, startOfCalendarDay } = await import('@/lib/calendar-dates')
    const { expenses } = await loadCreditCardActivityLedger([card], owner, startOfCalendarDay(DAY), endOfCalendarDay(DAY))
    expect(expenses).toHaveLength(ON_DAY.length)
    expect(new Set(expenses.map((row) => formatCalendarDate(row.effectiveAt)))).toEqual(new Set([DAY]))
  })

  it('card statement and ledger totals agree on the open cycle', async () => {
    const service = await import('@/lib/finance/credit-card-statement.service')
    const { parseCalendarDate } = await import('@/lib/calendar-dates')
    const statement = await service.getCreditCardStatementByOwner(card, owner, parseCalendarDate('2024-03-12'))
    const window = service.resolveCreditCardStatementWindow(parseCalendarDate('2024-03-12'), 20, 5)
    const ledger = await service.loadCreditCardActivityLedger([card], owner, window.currentCycleStart, window.currentCycleEnd)
    expect(ledger.expenses).toHaveLength(ON_DAY.length + 2)
    const text = JSON.stringify(statement)
    for (const time of ON_DAY) expect(text).toContain(`${DAY} ${time}`)
  })

  it('debt breakdown shows the stored day', async () => {
    const { getLiquidityDebtBreakdown } = await import('@/lib/finance/liquidity-debt-breakdown.service')
    const { parseCalendarDate } = await import('@/lib/calendar-dates')
    const breakdown = await getLiquidityDebtBreakdown(owner, parseCalendarDate('2024-03-12'))
    const lines = breakdown.accounts.flatMap((account) => account.blocks).flatMap((block) => block.lines)
    const cycle = lines.filter((line) => line.kind === 'cycle')
    expect(cycle.length).toBeGreaterThan(0)
    expect(cycle.map((line) => line.dueDate)).toEqual(cycle.map((line) => dayOf(line.title)))
  })
})
