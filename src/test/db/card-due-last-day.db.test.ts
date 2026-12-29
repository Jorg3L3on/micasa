import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd, getDaysInCalendarMonth, shiftCalendarMonth } from '@/lib/fortnight-calendar'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * A card payment is in one quincena: the one that holds its due date. The last day
 * of a month is in the 1ª of the next one. Every card here closes on day 10.
 */
const CUTOFF = 10
const ymd = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, getDaysInCalendarMonth(year, month))).padStart(2, '0')}`

describe.skipIf(!DB_URL)('cards due at the end of the month (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let statements: typeof import('@/lib/finance/credit-card-statement.service')
  let plans: typeof import('@/lib/finance/credit-card-payment-plan.service')
  let commitments: typeof import('@/lib/mcp/upcoming-commitments.service')
  let liquidity: typeof import('@/lib/finance/liquidity-projection.service')
  let fortnights: typeof import('@/lib/fortnights')
  let owner: { user_id: number; house_id: null }
  let categoryId: number

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)
  const today = (day: string) => vi.setSystemTime(new Date(`${day}T18:00:00Z`))
  const quincena = (year: number, month: number, period: 'FIRST' | 'SECOND') =>
    asSystem(async () =>
      (await fortnights.resolveOrCreateFortnight({ ownerType: 'user', ownerId: owner.user_id, year, month, period })).id,
    )
  const newCard = (dueDay: number, amount = 90000) =>
    asSystem(async () =>
      (
        await prisma.wallet.create({
          data: {
            ...owner,
            name: `Pago ${dueDay}`,
            type: 'CREDIT_CARD',
            amount,
            credit_limit: 900000,
            cutoff_day: CUTOFF,
            due_day: dueDay,
          },
        })
      ).id,
    )
  const purchase = (card: number, day: string, amount: number) =>
    asSystem(async () => {
      const ref = getCalendarFortnightRefForYmd(day)
      return prisma.expense.create({
        data: {
          ...owner,
          description: 'Compra',
          amount,
          is_paid: true,
          payment_date: parseCalendarDate(day),
          wallet_id: card,
          category_id: categoryId,
          fortnight_id: await quincena(ref.year, ref.month, ref.period),
        },
      })
    })
  /** Registered with its expense in that quincena, as the Panel does. */
  const pay = (card: number, day: string, amount: number, fortnightId?: number) =>
    asSystem(async () => {
      const expense = fortnightId
        ? await prisma.expense.create({
            data: {
              ...owner,
              description: 'Pago tarjeta',
              amount,
              is_paid: true,
              payment_date: parseCalendarDate(day),
              category_id: categoryId,
              fortnight_id: fortnightId,
            },
          })
        : null
      return prisma.creditCardPayment.create({
        data: {
          ...owner,
          credit_card_wallet_id: card,
          amount,
          paid_at: parseCalendarDate(day),
          expense_id: expense?.id ?? null,
        },
      })
    })

  type Row = [quincena: string, due: string, amount: number]
  const panel = async (card: number, year: number, month: number): Promise<Row[]> => {
    const { first, second } = await statements.getDuePaymentsForPlannerMonth(owner, year, month)
    return (['FIRST', 'SECOND'] as const).flatMap((period) =>
      (period === 'FIRST' ? first : second)
        .filter((item) => item.walletId === card)
        .map((item): Row => [`${year}-${month}-${period}`, item.statementDueDate, item.periodObligation?.amount ?? -1]),
    )
  }
  const page = async (card: number, asOf: string) => {
    const statement = await statements.getCreditCardStatementByOwner(card, owner, parseCalendarDate(asOf))
    return [statement.statement_due_date, statement.period_obligation.amount]
  }
  const claude = async (from: string, to: string) =>
    (await commitments.listUpcomingCommitments({ ownerFilter: owner, from, to })).items.map((item) => [
      item.date,
      item.amount,
    ])

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T18:00:00Z') })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    statements = await import('@/lib/finance/credit-card-statement.service')
    plans = await import('@/lib/finance/credit-card-payment-plan.service')
    commitments = await import('@/lib/mcp/upcoming-commitments.service')
    liquidity = await import('@/lib/finance/liquidity-projection.service')
    fortnights = await import('@/lib/fortnights')
  })
  beforeEach(async () => {
    today('2026-06-20')
    await asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Fin de mes', email: `fin-${randomUUID()}@example.test`, password: 'x' },
      })
      owner = { user_id: user.id, house_id: null }
      categoryId = (await prisma.category.create({ data: { ...owner, name: 'Varios', kind: 'EXPENSE' } })).id
    })
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  it('every due day, dec 2025 to mar 2027: each statement once, in the quincena of its date', async () => {
    const months = Array.from({ length: 16 }, (_, index) => shiftCalendarMonth(2025, 12, index))
    const expected = new Map<number, Row[]>()
    for (let dueDay = 1; dueDay <= 31; dueDay += 1) {
      const card = await newCard(dueDay)
      const rows: Row[] = []
      // One purchase per statement, each with its own amount.
      for (let index = -2; index <= 16; index += 1) {
        const bought = shiftCalendarMonth(2025, 12, index)
        const amount = 100 + index
        await purchase(card, ymd(bought.year, bought.month, 5), amount)
        const dueMonth = dueDay > CUTOFF ? bought : shiftCalendarMonth(bought.year, bought.month, 1)
        const due = ymd(dueMonth.year, dueMonth.month, dueDay)
        const ref = getCalendarFortnightRefForYmd(due)
        if (months.some((month) => month.year === ref.year && month.month === ref.month)) {
          rows.push([`${ref.year}-${ref.month}-${ref.period}`, due, amount])
        }
      }
      expected.set(card, rows)
    }
    const shown = new Map<number, Row[]>([...expected.keys()].map((card) => [card, []]))
    for (const { year, month } of months) {
      for (const card of shown.keys()) shown.get(card)!.push(...(await panel(card, year, month)))
    }
    for (const [card, rows] of expected) expect(shown.get(card)).toEqual(rows)
  }, 240_000)

  it.each([
    [30, [['2026-06-30', 60], ['2026-07-30', 70], ['2026-08-30', 80]]],
    [31, [['2026-06-30', 60], ['2026-07-31', 70], ['2026-08-31', 80]]],
  ] as const)('due day %i: Panel, card page, Claude and liquidity agree', async (dueDay, dues) => {
    const card = await newCard(dueDay)
    for (const month of [6, 7, 8]) await purchase(card, ymd(2026, month, 5), month * 10)
    const rows = (await Promise.all([6, 7, 8, 9].map((month) => panel(card, 2026, month)))).flat()
    expect(rows.map(([, due, amount]) => [due, amount])).toEqual(dues)
    for (const [due, amount] of dues) expect(await page(card, due)).toEqual([due, amount])
    expect(await claude('2026-06-01', '2026-08-31')).toEqual(dues)
    for (const [due, amount] of dues) {
      const [year, month] = due.split('-').map(Number) as [number, number]
      const listed = await commitments.listUpcomingCommitmentsForMonth(owner, year, month)
      expect(listed.items.map((item) => [item.date, item.amount])).toEqual([[due, amount]])
    }
    const { milestones } = await liquidity.getLiquidityProjection({
      ownerFilter: owner,
      asOf: new Date(),
      until: parseCalendarDate('2026-08-31'),
    })
    expect(milestones.map((row) => [row.due_date, row.total_due])).toEqual(dues)
  })

  describe('due day 30, statements of 10 jun (due 30 jun) and 10 jul (due 30 jul)', () => {
    let card: number
    let firstOfJuly: number
    const owes = async (jun: number, jul: number) => {
      expect(await panel(card, 2026, 7)).toEqual([
        ['2026-7-FIRST', '2026-06-30', jun],
        ['2026-7-SECOND', '2026-07-30', jul],
      ])
      expect(await page(card, '2026-06-30')).toEqual(['2026-06-30', jun])
      expect(await page(card, '2026-07-30')).toEqual(['2026-07-30', jul])
    }
    const plan = (amount: number, fortnight: number, options?: { declareZero?: boolean }) =>
      asSystem(() => plans.upsertCreditCardPaymentPlan(owner, fortnight, card, amount, options))
    /** As Panel saved it before: the 1ª of july showed the statement due 30 jul. */
    const oldPlan = (amount: number) =>
      asSystem(() =>
        prisma.creditCardPaymentPlan.create({
          data: {
            ...owner,
            credit_card_wallet_id: card,
            fortnight_id: firstOfJuly,
            planned_amount: amount,
            anchor_statement_end: parseCalendarDate('2026-07-10'),
          },
        }),
      )

    beforeEach(async () => {
      card = await newCard(30)
      firstOfJuly = await quincena(2026, 7, 'FIRST')
      await purchase(card, '2026-06-05', 60)
      await purchase(card, '2026-07-05', 70)
    })

    it('a payment of the 1ª pays the statement due there, before or after the date', async () => {
      await pay(card, '2026-06-30', 20, firstOfJuly)
      await owes(40, 70)
      await pay(card, '2026-07-05', 40, firstOfJuly)
      await owes(0, 70)
    })

    it('the summary of each quincena adds the statement due there', async () => {
      const sum = async (month: number, period: 'FIRST' | 'SECOND') =>
        (await statements.sumPlannerCardDueForFortnight(owner, 2026, month, period)).total
      expect([
        await sum(6, 'SECOND'),
        await sum(7, 'FIRST'),
        await sum(7, 'SECOND'),
        await sum(8, 'FIRST'),
      ]).toEqual([0, 60, 70, 0])
    })

    it('payments saved for the statement due 30 jul are still for it', async () => {
      await pay(card, '2026-07-12', 25, firstOfJuly)
      await owes(60, 45)
      await pay(card, '2026-07-28', 15, await quincena(2026, 7, 'SECOND'))
      await owes(60, 30)
      await pay(card, '2026-07-29', 30)
      await owes(60, 0)
    })

    it('an amount saved in the 1ª of july for 30 jul goes with that statement', async () => {
      await oldPlan(45)
      await owes(60, 45)
    })

    it('a new amount for 30 jun does not take the old one, and removing it leaves it', async () => {
      await oldPlan(45)
      await plan(33, firstOfJuly)
      await owes(33, 45)
      await asSystem(() => plans.clearCreditCardPaymentPlan(owner, firstOfJuly, card))
      await owes(60, 45)
    })

    it('a new amount for 30 jul wins over the old one', async () => {
      await oldPlan(45)
      today('2026-06-21')
      await plan(50, await quincena(2026, 7, 'SECOND'))
      await owes(60, 50)
      await plan(33, firstOfJuly)
      await owes(33, 50)
    })

    it('a declared $0 is only for its statement', async () => {
      await plan(0, firstOfJuly, { declareZero: true })
      await owes(0, 70)
    })

    it('the calendar of the Panel shows each payment once, in the month of its date', async () => {
      const { listPaymentsCalendarForMonth } = await import('@/lib/finance/payments-calendar.service')
      const cards = async (month: number) =>
        (await asSystem(() => listPaymentsCalendarForMonth(owner, 2026, month))).items
          .filter((item) => item.type === 'revolving')
          .map((item) => [item.date, item.amount])
      expect(await cards(6)).toEqual([['2026-06-30', 60]])
      expect(await cards(7)).toEqual([['2026-07-30', 70]])
      // No amount yet: that statement has no purchases.
      expect(await cards(8)).toEqual([['2026-08-30', null]])
    })
  })

  it('the same thing bought twice, one statement apart: every screen asks for both', async () => {
    const card = await newCard(30)
    const buy = (number: number, day: string) =>
      asSystem(async () => {
        const row = await purchase(card, day, 90)
        await prisma.expense.update({
          where: { id: row.id },
          data: { credit_installment_current: number, credit_installment_total: 6 },
        })
      })
    await buy(1, '2026-05-05')
    await buy(1, '2026-06-05')
    // The statement of 10 jun has cuota 1 of the second and asks for cuota 2 of the first.
    expect(await panel(card, 2026, 7)).toEqual([
      ['2026-7-FIRST', '2026-06-30', 180],
      ['2026-7-SECOND', '2026-07-30', 180],
    ])
    for (const due of ['2026-06-30', '2026-07-30']) {
      expect(await page(card, due)).toEqual([due, 180])
      expect(await claude(due, due)).toEqual([[due, 180]])
    }
    // Writing down each cuota changes nothing.
    await buy(2, '2026-06-05')
    expect(await page(card, '2026-06-30')).toEqual(['2026-06-30', 180])
    expect(await page(card, '2026-07-30')).toEqual(['2026-07-30', 180])
  })

  it('bought twice the same day also counts as two', async () => {
    const card = await newCard(31)
    for (let copy = 0; copy < 2; copy += 1) {
      await asSystem(async () => {
        const row = await purchase(card, '2026-05-05', 90)
        await prisma.expense.update({
          where: { id: row.id },
          data: { credit_installment_current: 1, credit_installment_total: 6 },
        })
      })
    }
    expect((await panel(card, 2026, 7))[0]).toEqual(['2026-7-FIRST', '2026-06-30', 180])
    expect(await page(card, '2026-06-30')).toEqual(['2026-06-30', 180])
    expect(await claude('2026-06-30', '2026-06-30')).toEqual([['2026-06-30', 180]])
  })
})
