import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  coerceToCalendarDate,
  coerceToCalendarDayStart,
  fromDatabaseTimestamp,
  parseCalendarDate,
} from '@/lib/calendar-dates'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * Card: corte 15, pago 5. On 20 mar the closed statement is 16 feb – 15 mar
 * (due 5 abr) and the open cycle is 16 mar – 15 abr.
 */
const AS_OF = parseCalendarDate('2026-03-20')

/** `payment_date` is stored at Mexico City midnight or, in older rows, at UTC noon. */
const STORED_HOURS = { '06:00 UTC': coerceToCalendarDayStart, '12:00 UTC': coerceToCalendarDate }

/** One power of two per day, so a total says exactly which days it holds. */
const DAYS = {
  '2026-02-15': 1, // day before the statement
  '2026-02-16': 2, // first day of the statement
  '2026-03-15': 4, // last day of the statement
  '2026-03-16': 8, // first day of the open cycle
  '2026-04-15': 16, // last day of the open cycle
  '2026-04-16': 32, // day after it
}
/** Same idea for the second quincena of March: 15 to 30. */
const QUINCENA_DAYS = { '2026-03-14': 1, '2026-03-15': 2, '2026-03-30': 4, '2026-03-31': 8 }
const QUINCENA = 2 + 4
const STATEMENT = 2 + 4
const OPEN_CYCLE = 8 + 16

describe.skipIf(!DB_URL)('card cycle boundaries by civil day (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let service: typeof import('@/lib/finance/credit-card-statement.service')

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

  const newCard = () =>
    asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Corte', email: `cycle-${randomUUID()}@example.test`, password: 'x' },
      })
      const owner = { user_id: user.id, house_id: null }
      const card = await prisma.wallet.create({
        data: { ...owner, name: 'Tarjeta', type: 'CREDIT_CARD', amount: 5000, credit_limit: 90000, cutoff_day: 15, due_day: 5 },
      })
      const category = await prisma.category.create({ data: { ...owner, name: 'Varios', kind: 'EXPENSE' } })
      const fortnight = await prisma.fortnight.create({
        data: {
          ...owner,
          label: 'Marzo',
          year: 2026,
          month: 3,
          period: 'FIRST',
          start_date: parseCalendarDate('2026-02-28'),
          end_date: parseCalendarDate('2026-03-14'),
        },
      })
      return { owner, cardId: card.id, categoryId: category.id, fortnightId: fortnight.id }
    })
  type Card = Awaited<ReturnType<typeof newCard>>

  const purchase = (
    card: Card,
    paymentDate: Date | null,
    amount: number,
    cuota?: [number, number],
    createdAt?: Date,
  ) =>
    asSystem(() =>
      prisma.expense.create({
        data: {
          ...card.owner,
          description: 'Compra',
          amount,
          is_paid: true,
          payment_date: paymentDate,
          created_at: createdAt,
          wallet_id: card.cardId,
          category_id: card.categoryId,
          fortnight_id: card.fortnightId,
          credit_installment_current: cuota?.[0],
          credit_installment_total: cuota?.[1],
        },
      }),
    )

  /** Row of the Panel (abril) for the statement that closed on 15 mar. */
  const panelRow = async (card: Card) => {
    const { first, second } = await service.getDuePaymentsForPlannerMonth(card.owner, 2026, 4)
    return [...first, ...second].find((item) => item.walletId === card.cardId)
  }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    service = await import('@/lib/finance/credit-card-statement.service')
  })
  afterAll(closeTestPool)

  describe.each(Object.entries(STORED_HOURS))('purchases stored at %s', (_hour, store) => {
    let card: Card
    beforeAll(async () => {
      card = await newCard()
      for (const [ymd, amount] of Object.entries(DAYS)) await purchase(card, store(ymd), amount)
    })

    it('card detail', async () => {
      const statement = await service.getCreditCardStatementByOwner(card.cardId, card.owner, AS_OF)
      expect(statement.last_statement_balance).toBe(STATEMENT)
      expect(statement.current_cycle_purchases).toBe(OPEN_CYCLE)
      expect(statement.statement_purchases.map((p) => p.payment_date)).toEqual(['2026-03-15', '2026-02-16'])
      expect(statement.current_cycle_purchase_items.map((p) => p.payment_date)).toEqual(['2026-04-15', '2026-03-16'])
    })

    it('Panel card payments', async () => {
      expect((await panelRow(card))?.nextDuePayment).toBe(STATEMENT)
    })

    it('statement breakdown and liquidity ledger', async () => {
      const window = service.resolveCreditCardStatementWindow(AS_OF, 15, 5)
      const breakdown = await service.getStatementObligationBreakdownByWallet([card.cardId], window, card.owner, 15, 5)
      expect(breakdown.get(card.cardId)?.last_statement_balance).toBe(STATEMENT)

      const ledger = await service.loadCreditCardActivityLedger(
        [card.cardId],
        card.owner,
        window.statementStart,
        window.currentCycleEnd,
      )
      const row = service
        .computeObligationBreakdownFromLedger([card.cardId], window, ledger.expenses, ledger.payments)
        .get(card.cardId)
      expect(row?.last_statement_balance).toBe(STATEMENT)
      expect(row?.current_cycle_purchases).toBe(OPEN_CYCLE)
    })
  })

  // `paid_at` goes through the wall-clock write shim: 06:00 when captured by
  // hand, 00:00 when it comes from an imported statement.
  it.each(Object.entries({ captured: coerceToCalendarDate, imported: coerceToCalendarDayStart }))(
    'card payments: %s',
    async (_origin, store) => {
      const card = await newCard()
      await asSystem(async () => {
        for (const [ymd, amount] of Object.entries(DAYS)) {
          await prisma.creditCardPayment.create({
            data: { ...card.owner, credit_card_wallet_id: card.cardId, amount, paid_at: store(ymd) },
          })
        }
      })
      const statement = await service.getCreditCardStatementByOwner(card.cardId, card.owner, AS_OF)
      expect(statement.current_cycle_payments).toBe(OPEN_CYCLE)
      expect(statement.payments_applied_to_statement).toBe(OPEN_CYCLE)

      const window = service.resolveCreditCardStatementWindow(AS_OF, 15, 5)
      const ledger = await service.loadCreditCardActivityLedger(
        [card.cardId],
        card.owner,
        window.statementStart,
        window.currentCycleEnd,
      )
      const row = service
        .computeObligationBreakdownFromLedger([card.cardId], window, ledger.expenses, ledger.payments)
        .get(card.cardId)
      expect(row?.payments_applied_to_statement).toBe(OPEN_CYCLE)
    },
  )

  it.each(['2026-02-16', '2026-03-01', '2026-03-15'])(
    'Panel counts a cuota dated %s once',
    async (ymd) => {
      const card = await newCard()
      await purchase(card, coerceToCalendarDayStart(ymd), 300, [1, 6])
      expect((await panelRow(card))?.nextDuePayment).toBe(300)
    },
  )

  // No payment_date: the day comes from created_at, a Mexico City wall clock.
  describe.each(['00:00:00.000', '05:59:59.999', '06:00:00.000', '23:59:59.999'])(
    'undated purchases created at %s',
    (time) => {
      const EDGES = {
        '2026-02-16': 2, // first day of the statement
        '2026-03-15': 4, // cutoff
        '2026-03-16': 8, // first day of the open cycle
        '2026-04-15': 16, // next cutoff
      }
      let card: Card
      beforeAll(async () => {
        card = await newCard()
        for (const [ymd, amount] of Object.entries(EDGES)) {
          const { id } = await purchase(card, null, amount, undefined, fromDatabaseTimestamp(new Date(`${ymd}T${time}Z`)))
          const [row] = await prisma.$queryRaw<Array<{ at: string }>>`
            SELECT to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS at FROM "Expense" WHERE id = ${id}`
          expect(row?.at).toBe(`${ymd}T${time}`)
        }
      })

      it('card detail and Panel', async () => {
        const statement = await service.getCreditCardStatementByOwner(card.cardId, card.owner, AS_OF)
        expect(statement.last_statement_balance).toBe(STATEMENT)
        expect(statement.current_cycle_purchases).toBe(OPEN_CYCLE)
        expect(statement.statement_purchases.map((p) => p.payment_date).sort()).toEqual(['2026-02-16', '2026-03-15'])
        expect(statement.current_cycle_purchase_items.map((p) => p.payment_date).sort()).toEqual([
          '2026-03-16',
          '2026-04-15',
        ])
        expect((await panelRow(card))?.nextDuePayment).toBe(STATEMENT)
      })

      it('counts each one in exactly one statement', async () => {
        const windows = ['2026-02-20', '2026-03-20', '2026-04-20', '2026-05-20'].map((ymd) =>
          service.resolveCreditCardStatementWindow(parseCalendarDate(ymd), 15, 5),
        )
        const expected = [0, STATEMENT, OPEN_CYCLE, 0]
        const ledger = await service.loadCreditCardActivityLedger(
          [card.cardId],
          card.owner,
          windows[0]!.statementStart,
          windows[3]!.currentCycleEnd,
        )
        const fromSql: Array<number | undefined> = []
        const fromLedger: Array<number | undefined> = []
        for (const window of windows) {
          const sql = await service.getStatementObligationBreakdownByWallet([card.cardId], window, card.owner, 15, 5)
          fromSql.push(sql.get(card.cardId)?.last_statement_balance)
          const rows = service.computeObligationBreakdownFromLedger([card.cardId], window, ledger.expenses, [])
          fromLedger.push(rows.get(card.cardId)?.last_statement_balance)
        }
        expect(fromSql).toEqual(expected)
        expect(fromLedger).toEqual(expected)
      })

      it('debt breakdown lists the open cycle', async () => {
        const { getLiquidityDebtBreakdown } = await import('@/lib/finance/liquidity-debt-breakdown.service')
        const text = JSON.stringify(await getLiquidityDebtBreakdown(card.owner, AS_OF))
        const amounts = [...text.matchAll(/"kind":"cycle"[^}]*?"amount":(\d+)/g)].map((match) => Number(match[1]))
        expect(amounts.sort((a, b) => a - b)).toEqual([8, 16])
      })
    },
  )

  describe('quincena edges', () => {
    /** Bounds as the app saves them and reads them back. */
    const secondQuincena = async (card: Card) => {
      const { resolveOrCreateFortnight } = await import('@/lib/fortnights')
      const { id } = await asSystem(() =>
        resolveOrCreateFortnight({ ownerType: 'user', ownerId: card.owner.user_id, year: 2026, month: 3, period: 'SECOND' }),
      )
      return prisma.fortnight.findUniqueOrThrow({ where: { id } })
    }

    it.each(Object.entries(STORED_HOURS))('budget spend, purchases stored at %s', async (_hour, store) => {
      const spend = await import('@/lib/finance/budget-period-spend')
      const card = await newCard()
      const window = await secondQuincena(card)
      for (const [ymd, amount] of Object.entries(QUINCENA_DAYS)) await purchase(card, store(ymd), amount)

      const allocations = [{ wallet_id: null, category_id: card.categoryId, amount: 100 }]
      const one = await spend.computePeriodSpendByAllocations(prisma, allocations, window, card.owner)
      const [batched] = await spend.computePeriodSpendsByAllocations(prisma, [{ allocations, window }], card.owner)
      expect(one.total_spent).toBe(QUINCENA)
      expect(batched?.total_spent).toBe(QUINCENA)
    })

    it.each(Object.entries({ captured: coerceToCalendarDate, imported: coerceToCalendarDayStart }))(
      'Panel card payments: %s',
      async (_origin, store) => {
        const planning = await import('@/lib/finance/planning-credit-card-payments')
        const card = await newCard()
        const range = planning.unionPaidAtRangeFromFortnights([await secondQuincena(card)])
        await asSystem(async () => {
          for (const [ymd, amount] of Object.entries(QUINCENA_DAYS)) {
            await prisma.creditCardPayment.create({
              data: { ...card.owner, credit_card_wallet_id: card.cardId, amount, paid_at: store(ymd) },
            })
          }
        })
        expect((await planning.aggregateOrphanCreditCardPaymentsForPlanning(card.owner, range)).total).toBe(QUINCENA)
      },
    )
  })
})
