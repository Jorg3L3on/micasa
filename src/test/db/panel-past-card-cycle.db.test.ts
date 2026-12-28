import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * Panel against the card page for the same statement. Today is 20 jun.
 *   before: corte 15, pago 5.  May shows the statement 16 mar – 15 abr, due 5 may; next cycle 16 abr – 15 may.
 *   after:  corte 5, pago 20.  May shows the statement 6 abr – 5 may, due 20 may; next cycle 6 may – 5 jun.
 * Both are past: a later statement has closed.
 */
const TODAY = '2026-06-20'
const CARDS = {
  before: { cutoff: 15, due: 5, period: 'FIRST', charge: '2026-04-10', next: '2026-04-20', paid: '2026-05-03', dueDate: '2026-05-05' },
  after: { cutoff: 5, due: 20, period: 'SECOND', charge: '2026-04-20', next: '2026-05-10', paid: '2026-05-18', dueDate: '2026-05-20' },
} as const
type Kind = keyof typeof CARDS

describe.skipIf(!DB_URL)('past card cycles in Panel (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let statements: typeof import('@/lib/finance/credit-card-statement.service')
  let plans: typeof import('@/lib/finance/credit-card-payment-plan.service')
  let planning: typeof import('@/lib/finance/planning-transactions.service')
  let reports: typeof import('@/lib/finance/report-summary.service')
  let commitments: typeof import('@/lib/mcp/upcoming-commitments.service')
  let owner: { user_id: number; house_id: null }
  let categoryId: number
  let fortnights: Record<string, number>

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

  const newCard = (kind: Kind, data: { minimum_payment?: number } = {}) =>
    asSystem(async () => {
      const wallet = await prisma.wallet.create({
        data: {
          ...owner,
          name: `Tarjeta ${kind}`,
          type: 'CREDIT_CARD',
          amount: 5000,
          credit_limit: 90000,
          cutoff_day: CARDS[kind].cutoff,
          due_day: CARDS[kind].due,
          ...data,
        },
      })
      return wallet.id
    })
  const purchase = (card: number, day: string, amount: number) =>
    asSystem(() =>
      prisma.expense.create({
        data: {
          ...owner,
          description: 'Compra',
          amount,
          is_paid: true,
          payment_date: parseCalendarDate(day),
          wallet_id: card,
          category_id: categoryId,
          fortnight_id: fortnights['5-FIRST'],
        },
      }),
    )
  const pay = (card: number, day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardPayment.create({
        data: { ...owner, credit_card_wallet_id: card, amount, paid_at: parseCalendarDate(day) },
      }),
    )
  const schedule = (card: number, day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardScheduledPayment.create({
        data: { ...owner, credit_card_wallet_id: card, amount, due_date: parseCalendarDate(day) },
      }),
    )
  const plan = (card: number, kind: Kind, amount: number, declareZero = false) =>
    asSystem(() =>
      plans.upsertCreditCardPaymentPlan(owner, fortnights[`5-${CARDS[kind].period}`], card, amount, { declareZero }),
    )

  const panelRow = async (card: number, month = 5) => {
    const { first, second } = await statements.getDuePaymentsForPlannerMonth(owner, 2026, month)
    return [...first, ...second].find((item) => item.walletId === card)
  }
  const pageAmount = async (card: number, kind: Kind) => {
    const page = await statements.getCreditCardStatementByOwner(card, owner, parseCalendarDate(`2026-05-${String(CARDS[kind].due - 1).padStart(2, '0')}`))
    return page.period_obligation.amount
  }
  /** Every total Panel shows for the closed quincena of this card. */
  const panelTotals = async (kind: Kind) => {
    const { period } = CARDS[kind]
    const scope = { ownerFilter: owner, year: '2026', month: '05', period, excludeCreditInstallment: true }
    const [due, summary, rows, calendar] = await Promise.all([
      statements.sumPlannerCardDueForFortnight(owner, 2026, 5, period),
      reports.getReportSummary(scope),
      planning.listPlanningTransactions({ ...scope, type: 'expense' }),
      commitments.listUpcomingCommitmentsForMonth(owner, 2026, 5),
    ])
    return {
      due: due.total,
      gaps: due.obligationGapCount,
      unpaid: summary.totalUnpaid,
      pendingRows: rows.filter((row) => row.id < 0).map((row) => row.amount),
      calendar: calendar.items.map((item) => item.amount),
    }
  }
  const owes = (amount: number) =>
    amount === 0
      ? { due: 0, gaps: 0, unpaid: 0, pendingRows: [], calendar: [] }
      : { due: amount, gaps: 0, unpaid: amount, pendingRows: [amount], calendar: [amount] }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T18:00:00Z`) })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    statements = await import('@/lib/finance/credit-card-statement.service')
    plans = await import('@/lib/finance/credit-card-payment-plan.service')
    planning = await import('@/lib/finance/planning-transactions.service')
    reports = await import('@/lib/finance/report-summary.service')
    commitments = await import('@/lib/mcp/upcoming-commitments.service')
  })
  beforeEach(async () => {
    vi.setSystemTime(new Date(`${TODAY}T18:00:00Z`))
    await asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Panel', email: `panel-${randomUUID()}@example.test`, password: 'x' },
      })
      owner = { user_id: user.id, house_id: null }
      categoryId = (await prisma.category.create({ data: { ...owner, name: 'Varios', kind: 'EXPENSE' } })).id
      fortnights = {}
      for (const [month, period, start, end] of [
        [5, 'FIRST', '2026-04-30', '2026-05-14'],
        [5, 'SECOND', '2026-05-15', '2026-05-30'],
        [6, 'FIRST', '2026-05-31', '2026-06-14'],
        [6, 'SECOND', '2026-06-15', '2026-06-29'],
        [7, 'FIRST', '2026-06-30', '2026-07-14'],
      ] as const) {
        const row = await prisma.fortnight.create({
          data: {
            ...owner,
            label: `${month} ${period}`,
            year: 2026,
            month,
            period,
            start_date: parseCalendarDate(start),
            end_date: parseCalendarDate(end),
          },
        })
        fortnights[`${month}-${period}`] = row.id
      }
    })
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  describe.each(['before', 'after'] as const)('due day %s the cutoff', (kind) => {
    const { charge, next, paid, dueDate } = CARDS[kind]

    it('without charges owes nothing, whatever the next cycle bought', async () => {
      const card = await newCard(kind)
      await purchase(card, next, 300)
      expect(await pageAmount(card, kind)).toBe(0)
      expect(await panelTotals(kind)).toEqual(owes(0))
      expect(await panelRow(card)).toBeUndefined()
    })

    it("without charges does not show the card's saved minimum", async () => {
      const card = await newCard(kind, { minimum_payment: 200 })
      expect(await pageAmount(card, kind)).toBe(0)
      expect(await panelTotals(kind)).toEqual(owes(0))
    })

    it('without charges does not show a cuota of a later cycle', async () => {
      const card = await newCard(kind)
      await schedule(card, '2026-07-05', 650)
      expect(await pageAmount(card, kind)).toBe(0)
      expect(await panelTotals(kind)).toEqual(owes(0))
    })

    it('keeps its own unpaid charges', async () => {
      const card = await newCard(kind, { minimum_payment: 200 })
      await purchase(card, charge, 120)
      await purchase(card, next, 300)
      await pay(card, paid, 20)
      expect(await pageAmount(card, kind)).toBe(100)
      expect(await panelTotals(kind)).toEqual(owes(100))
      expect(await panelRow(card)).toMatchObject({ plannerStatus: 'vencido', statementDueDate: dueDate })
    })

    it('fully paid stays in the list as paid', async () => {
      const card = await newCard(kind)
      await purchase(card, charge, 120)
      await purchase(card, next, 300)
      await pay(card, paid, 120)
      expect(await pageAmount(card, kind)).toBe(0)
      expect(await panelTotals(kind)).toEqual(owes(0))
      expect(await panelRow(card)).toMatchObject({ plannerStatus: 'pagado' })
    })

    it('paid without registered charges stays as paid', async () => {
      const card = await newCard(kind)
      await purchase(card, next, 300)
      await pay(card, paid, 120)
      expect(await pageAmount(card, kind)).toBe(0)
      expect(await panelTotals(kind)).toEqual(owes(0))
      expect(await panelRow(card)).toMatchObject({ plannerStatus: 'pagado' })
    })

    it('keeps an imported total', async () => {
      const card = await newCard(kind)
      await purchase(card, next, 300)
      await asSystem(() =>
        prisma.creditCardStatementImport.create({
          data: {
            wallet_id: card,
            provider: 'MERCADO_PAGO',
            created_by_user_id: owner.user_id,
            total_due: 480,
            payment_due_date: parseCalendarDate(dueDate),
          },
        }),
      )
      expect(await pageAmount(card, kind)).toBe(480)
      expect(await panelTotals(kind)).toEqual(owes(480))
    })

    it('keeps its own cuota and adds nothing to it', async () => {
      const card = await newCard(kind)
      await purchase(card, next, 300)
      await schedule(card, dueDate, 75)
      expect(await pageAmount(card, kind)).toBe(75)
      expect(await panelTotals(kind)).toEqual(owes(75))
    })

    it('keeps a captured payment and a declared zero', async () => {
      const card = await newCard(kind)
      await purchase(card, next, 300)
      await plan(card, kind, 450)
      expect(await pageAmount(card, kind)).toBe(450)
      expect(await panelTotals(kind)).toEqual(owes(450))
      await plan(card, kind, 0, true)
      expect(await pageAmount(card, kind)).toBe(0)
      expect(await panelTotals(kind)).toEqual(owes(0))
      expect(await panelRow(card)).toMatchObject({ declaredZero: true, plannerStatus: 'sin_cargo' })
    })
  })

  describe('current and future cycles stay as they were', () => {
    it('estimates the live statement from the open cycle', async () => {
      const card = await newCard('before')
      await purchase(card, '2026-06-18', 300)
      const row = await panelRow(card, 7)
      expect(row).toMatchObject({ statementDueDate: '2026-07-05', nextDuePayment: 300, isEstimate: true })
      expect(row?.periodObligation).toMatchObject({ amount: 300, confidence: 'estimated' })
    })

    it('uses the saved minimum, or asks for the amount, on the live statement', async () => {
      const withMinimum = await newCard('after', { minimum_payment: 200 })
      const unknown = await newCard('after')
      vi.setSystemTime(new Date('2026-06-18T18:00:00Z'))
      expect((await panelRow(withMinimum, 6))?.periodObligation).toMatchObject({ amount: 200, basis: 'minimum' })
      expect(await panelRow(unknown, 6)).toMatchObject({ plannerStatus: 'falta_dato' })
    })

    it('a closed quincena keeps the estimate until the next statement closes', async () => {
      const card = await newCard('before')
      await purchase(card, '2026-05-20', 300)
      vi.setSystemTime(new Date('2026-06-14T18:00:00Z'))
      expect((await panelRow(card, 6))?.nextDuePayment).toBe(300)
      vi.setSystemTime(new Date('2026-06-15T18:00:00Z'))
      expect(await panelRow(card, 6)).toBeUndefined()
    })

    it('a future month still uses the saved minimum', async () => {
      const card = await newCard('before', { minimum_payment: 200 })
      expect((await panelRow(card, 8))?.periodObligation).toMatchObject({ amount: 200, basis: 'minimum' })
    })
  })

  it('liquidity starts at the live statement of each card', async () => {
    const { getLiquidityProjection } = await import('@/lib/finance/liquidity-projection.service')
    for (const kind of ['before', 'after'] as const) {
      const card = await newCard(kind, { minimum_payment: 200 })
      await purchase(card, CARDS[kind].charge, 120)
      await schedule(card, CARDS[kind].dueDate, 75)
    }
    const projection = await getLiquidityProjection({
      ownerFilter: owner,
      asOf: new Date(),
      until: parseCalendarDate('2026-07-31'),
    })
    expect(projection.milestones.map((milestone) => milestone.due_date)).toEqual(['2026-06-20', '2026-07-05', '2026-07-20'])
  })

  it('the planned payment on the card page follows the same rule', async () => {
    // Corte 5, pago 3. On 6 jun the quincena is open and the statement due 3 jun is already past.
    const card = await asSystem(() =>
      prisma.wallet.create({
        data: { ...owner, name: 'Corta', type: 'CREDIT_CARD', amount: 5000, credit_limit: 90000, cutoff_day: 5, due_day: 3, minimum_payment: 200 },
      }),
    )
    vi.setSystemTime(new Date('2026-06-06T18:00:00Z'))
    const views = await plans.getCreditCardPaymentPlanViews(owner, card.id)
    expect(views.map((view) => [view.month, view.effectiveAmount])).toEqual([[7, 200]])
    expect(await panelRow(card.id, 6)).toBeUndefined()
  })
})
