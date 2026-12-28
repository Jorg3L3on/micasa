import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * Panel and the card page ask for the same amount for the same statement, with
 * every kind of cuota. Today is 20 jun 2026.
 *   before: corte 15, pago 5.   after: corte 5, pago 20.
 * `charge` is a day inside the statement, `prev` one inside the statement before it.
 */
const TODAY = '2026-06-20'
const CYCLES = [
  { kind: 'before', when: 'past', month: 5, prev: '2026-03-10', charge: '2026-04-10', due: '2026-05-05', paid: '2026-05-03' },
  { kind: 'before', when: 'live', month: 7, prev: '2026-05-10', charge: '2026-06-10', due: '2026-07-05', paid: '2026-06-18' },
  { kind: 'before', when: 'future', month: 9, prev: '2026-07-10', charge: '2026-08-10', due: '2026-09-05', paid: null },
  { kind: 'after', when: 'past', month: 5, prev: '2026-03-20', charge: '2026-04-20', due: '2026-05-20', paid: '2026-05-18' },
  { kind: 'after', when: 'live', month: 6, prev: '2026-04-20', charge: '2026-05-20', due: '2026-06-20', paid: '2026-06-18' },
  { kind: 'after', when: 'future', month: 8, prev: '2026-06-18', charge: '2026-07-20', due: '2026-08-20', paid: null },
] as const
const DAYS = {
  before: { cutoff: 15, due: 5 },
  after: { cutoff: 5, due: 20 },
  // Cutoffs that fall inside the quincena of the due day.
  early: { cutoff: 17, due: 20 },
  late: { cutoff: 6, due: 5 },
} as const
type Kind = keyof typeof DAYS

describe.skipIf(!DB_URL)('Panel and the card page agree on every cuota (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let statements: typeof import('@/lib/finance/credit-card-statement.service')
  let plans: typeof import('@/lib/finance/credit-card-payment-plan.service')
  let commitments: typeof import('@/lib/mcp/upcoming-commitments.service')
  let liquidity: typeof import('@/lib/finance/liquidity-projection.service')
  let cycles: typeof import('@/lib/finance/card-obligation-cycle')
  let owner: { user_id: number; house_id: null }
  let categoryId: number
  let fortnights: Record<string, number>

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

  const newCard = (kind: Kind, data: { minimum_payment?: number; amount?: number } = {}) =>
    asSystem(async () => {
      const wallet = await prisma.wallet.create({
        data: {
          ...owner,
          name: `Tarjeta ${kind}`,
          type: 'CREDIT_CARD',
          amount: 5000,
          credit_limit: 90000,
          cutoff_day: DAYS[kind].cutoff,
          due_day: DAYS[kind].due,
          ...data,
        },
      })
      return wallet.id
    })
  const purchase = (card: number, day: string, amount: number, cuota?: [number, number], description = 'Compra') =>
    asSystem(() =>
      prisma.expense.create({
        data: {
          ...owner,
          description,
          amount,
          is_paid: true,
          payment_date: parseCalendarDate(day),
          wallet_id: card,
          category_id: categoryId,
          fortnight_id: fortnights['5-FIRST'],
          credit_installment_current: cuota?.[0] ?? null,
          credit_installment_total: cuota?.[1] ?? null,
        },
      }),
    )
  const pay = (card: number, day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardPayment.create({
        data: { ...owner, credit_card_wallet_id: card, amount, paid_at: parseCalendarDate(day) },
      }),
    )
  /** Paid from the Panel: the payment has an expense in that quincena. */
  const payInQuincena = (card: number, day: string, amount: number, quincena: string) =>
    asSystem(async () => {
      const expense = await prisma.expense.create({
        data: {
          ...owner,
          description: 'Pago tarjeta',
          amount,
          is_paid: true,
          payment_date: parseCalendarDate(day),
          category_id: categoryId,
          fortnight_id: fortnights[quincena]!,
        },
      })
      return prisma.creditCardPayment.create({
        data: {
          ...owner,
          credit_card_wallet_id: card,
          amount,
          paid_at: parseCalendarDate(day),
          expense_id: expense.id,
        },
      })
    })
  const schedule = (card: number, day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardScheduledPayment.create({
        data: { ...owner, credit_card_wallet_id: card, amount, due_date: parseCalendarDate(day) },
      }),
    )
  const installmentPlan = (card: number, day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardInstallmentPlan.create({
        data: {
          ...owner,
          credit_card_wallet_id: card,
          name: 'Pantalla',
          installment_amount: amount,
          total_installments: 1,
          payments: { create: { sequence: 1, due_date: parseCalendarDate(day), amount } },
        },
        include: { payments: true },
      }),
    )
  const importTotal = (card: number, dueDate: string, total: number) =>
    asSystem(() =>
      prisma.creditCardStatementImport.create({
        data: {
          wallet_id: card,
          provider: 'MERCADO_PAGO',
          created_by_user_id: owner.user_id,
          total_due: total,
          payment_due_date: parseCalendarDate(dueDate),
        },
      }),
    )

  const page = (card: number, kind: Kind, month: number) =>
    statements.getCreditCardStatementByOwner(
      card,
      owner,
      cycles.plannerAsOfForCardMonth({ year: 2026, month, cutoffDay: DAYS[kind].cutoff, dueDay: DAYS[kind].due }),
    )
  const panelRows = async (card: number, month: number) => {
    const { first, second } = await statements.getDuePaymentsForPlannerMonth(owner, 2026, month)
    return [...first, ...second].filter((item) => item.walletId === card)
  }
  /** What each screen asks for. Panel hides a card that owes nothing. */
  const asked = async (card: number, kind: Kind, month: number) => {
    const rows = await panelRows(card, month)
    return {
      page: (await page(card, kind, month)).period_obligation.amount,
      panel: rows.length === 0 ? 0 : rows.reduce((sum, row) => sum + (row.periodObligation?.amount ?? 0), 0),
    }
  }
  const both = (amount: number) => ({ page: amount, panel: amount })
  const project = (until: string) =>
    liquidity.getLiquidityProjection({ ownerFilter: owner, asOf: new Date(), until: parseCalendarDate(until) })

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T18:00:00Z`) })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    statements = await import('@/lib/finance/credit-card-statement.service')
    plans = await import('@/lib/finance/credit-card-payment-plan.service')
    commitments = await import('@/lib/mcp/upcoming-commitments.service')
    liquidity = await import('@/lib/finance/liquidity-projection.service')
    cycles = await import('@/lib/finance/card-obligation-cycle')
  })
  beforeEach(async () => {
    await asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Cuotas', email: `cuotas-${randomUUID()}@example.test`, password: 'x' },
      })
      owner = { user_id: user.id, house_id: null }
      categoryId = (await prisma.category.create({ data: { ...owner, name: 'Varios', kind: 'EXPENSE' } })).id
      fortnights = {}
      for (let month = 5; month <= 9; month += 1) {
        const mm = String(month).padStart(2, '0')
        for (const [period, start, end] of [
          ['FIRST', `2026-${mm}-01`, `2026-${mm}-14`],
          ['SECOND', `2026-${mm}-15`, `2026-${mm}-29`],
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
      }
    })
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  describe.each(CYCLES)('due day $kind the cutoff, $when cycle', ({ kind, month, prev, charge, due, paid }) => {
    it('asks for an MSI cuota nobody registered', async () => {
      const card = await newCard(kind)
      await purchase(card, prev, 90, [1, 6])
      expect(await asked(card, kind, month)).toEqual(both(90))
      await purchase(card, charge, 120)
      expect(await asked(card, kind, month)).toEqual(both(210))
    })

    it('counts a registered cuota once', async () => {
      const card = await newCard(kind)
      await purchase(card, prev, 90, [1, 6])
      await purchase(card, charge, 90, [2, 6])
      expect(await asked(card, kind, month)).toEqual(both(90))
    })

    it('adds a calendar cuota to the charges', async () => {
      const card = await newCard(kind)
      await schedule(card, due, 75)
      expect(await asked(card, kind, month)).toEqual(both(75))
      await purchase(card, charge, 120)
      expect(await asked(card, kind, month)).toEqual(both(195))
    })

    it('adds an installment plan cuota to the charges', async () => {
      const card = await newCard(kind)
      await installmentPlan(card, due, 75)
      expect(await asked(card, kind, month)).toEqual(both(75))
      await purchase(card, charge, 120)
      expect(await asked(card, kind, month)).toEqual(both(195))
    })

    it('an imported total already has every cuota inside', async () => {
      const card = await newCard(kind)
      await purchase(card, prev, 90, [1, 6])
      await purchase(card, charge, 120)
      await schedule(card, due, 75)
      await installmentPlan(card, due, 60)
      expect(await asked(card, kind, month)).toEqual(both(345))
      await importTotal(card, due, 480)
      expect(await asked(card, kind, month)).toEqual(both(480))
    })

    it('a captured payment and a declared $0 win over the cuotas', async () => {
      const card = await newCard(kind)
      const fortnight = fortnights[`${month}-${kind === 'before' ? 'FIRST' : 'SECOND'}`]
      await purchase(card, charge, 120)
      await schedule(card, due, 75)
      await asSystem(() => plans.upsertCreditCardPaymentPlan(owner, fortnight, card, 450))
      expect(await asked(card, kind, month)).toEqual(both(450))
      await asSystem(() => plans.upsertCreditCardPaymentPlan(owner, fortnight, card, 0, { declareZero: true }))
      expect(await asked(card, kind, month)).toEqual(both(0))
    })

    it('a card without debt owes nothing', async () => {
      const card = await newCard(kind, { amount: 0 })
      await schedule(card, due, 75)
      expect(await asked(card, kind, month)).toEqual(both(0))
    })

    it('a known cuota wins over the saved minimum', async () => {
      const card = await newCard(kind, { minimum_payment: 200 })
      await schedule(card, due, 75)
      expect(await asked(card, kind, month)).toEqual(both(75))
    })

    it.runIf(paid)('a payment lowers the total once', async () => {
      const card = await newCard(kind)
      await purchase(card, charge, 120)
      await schedule(card, due, 75)
      await pay(card, paid!, 20)
      expect(await asked(card, kind, month)).toEqual(both(175))
      expect((await panelRows(card, month))[0]).toMatchObject({ statementDueDate: due })
    })

    it.runIf(paid)('paying a cuota does not lower the charges too', async () => {
      const card = await newCard(kind)
      await purchase(card, charge, 120)
      const cuota = await schedule(card, due, 75)
      const plan = await installmentPlan(card, due, 60)
      const first = await pay(card, paid!, 75)
      await asSystem(() =>
        prisma.creditCardScheduledPayment.update({
          where: { id: cuota.id },
          data: { status: 'PAID', credit_card_payment_id: first.id },
        }),
      )
      expect(await asked(card, kind, month)).toEqual(both(180))
      const second = await pay(card, paid!, 60)
      await asSystem(async () => {
        await prisma.creditCardInstallmentPlanPayment.update({
          where: { id: plan.payments[0]!.id },
          data: { status: 'PAID', credit_card_payment_id: second.id },
        })
        await prisma.creditCardInstallmentPlan.update({ where: { id: plan.id }, data: { status: 'COMPLETED' } })
      })
      expect(await asked(card, kind, month)).toEqual(both(120))
      await pay(card, paid!, 120)
      expect(await asked(card, kind, month)).toEqual(both(0))
      expect((await panelRows(card, month))[0]).toMatchObject({ plannerStatus: 'pagado' })
    })
  })

  it('asks for each MSI cuota once, up to the last one', async () => {
    const card = await newCard('before')
    // Cuota 1 of 3 on 10 may belongs to the statement of 15 may, due 5 jun.
    await purchase(card, '2026-05-10', 90, [1, 3])
    const months = []
    for (const month of [6, 7, 8, 9]) months.push((await asked(card, 'before', month)).panel)
    expect(months).toEqual([90, 90, 90, 0])
  })

  it('a cuota registered one cycle late, or with its number in the name, is not asked twice', async () => {
    const card = await newCard('before')
    await purchase(card, '2026-05-10', 90, [1, 6], 'Pantalla 1 de 6')
    // Cuota 2 of the statement of 15 jun, written down three days after it closed.
    await purchase(card, '2026-06-18', 90, [2, 6], 'Pantalla 2 de 6')
    expect(await asked(card, 'before', 7)).toEqual(both(90)) // open-cycle estimate: the same cuota
    expect(await asked(card, 'before', 8)).toEqual(both(90))
  })

  it('a cuota dated in the other quincena is asked with its statement, not at $0', async () => {
    const card = await newCard('before')
    await purchase(card, '2026-06-10', 120)
    await schedule(card, '2026-06-25', 75) // statement of 15 jun, due 5 jul
    expect(await panelRows(card, 6)).toEqual([])
    expect(await asked(card, 'before', 7)).toEqual(both(195))
    expect((await panelRows(card, 7))[0]).toMatchObject({ visibleDueDate: '2026-07-05' })
  })

  it('the card page does not bring a cuota of a later statement', async () => {
    const card = await newCard('before')
    await schedule(card, '2026-08-05', 75)
    expect((await page(card, 'before', 7)).period_obligation).toMatchObject({ amount: null, confidence: 'missing' })
    expect((await panelRows(card, 7))[0]).toMatchObject({ plannerStatus: 'falta_dato' })
    expect(await asked(card, 'before', 8)).toEqual(both(75))
  })

  it('the planned payments of the card page follow', async () => {
    const card = await newCard('before')
    await purchase(card, '2026-05-10', 90, [1, 6])
    await purchase(card, '2026-06-10', 120)
    await schedule(card, '2026-07-05', 75)
    await installmentPlan(card, '2026-07-05', 60)
    const views = await plans.getCreditCardPaymentPlanViews(owner, card)
    expect(views.find((view) => view.month === 7)?.effectiveAmount).toBe(345)
  })

  it("Claude's commitments keep a card whose first cuota is on the last day of the month before", async () => {
    const card = await newCard('before')
    await purchase(card, '2026-06-10', 120)
    await schedule(card, '2026-06-30', 75)
    expect(await asked(card, 'before', 7)).toEqual(both(195))
    const { items } = await commitments.listUpcomingCommitmentsForMonth(owner, 2026, 7)
    expect(items.map((item) => [item.date, item.amount])).toEqual([['2026-07-05', 195]])
  })

  it("Claude's commitments add up to Panel, with the plan cuota in its own row", async () => {
    const card = await newCard('before')
    await purchase(card, '2026-05-10', 90, [1, 6])
    await purchase(card, '2026-06-10', 120)
    await schedule(card, '2026-07-05', 75)
    await installmentPlan(card, '2026-07-03', 60)
    expect(await asked(card, 'before', 7)).toEqual(both(345))
    const month = await commitments.listUpcomingCommitmentsForMonth(owner, 2026, 7)
    expect(month.items.map((item) => [item.type, item.amount])).toEqual([['msi', 60], ['revolving', 285]])
    const range = await commitments.listUpcomingCommitments({ ownerFilter: owner, from: '2026-07-01', to: '2026-09-29' })
    // jul 345, ago 90, sep 90
    expect(range.period_total).toBe(525)
  })

  it('liquidity asks for the same, and its monthly totals keep each cuota once', async () => {
    const card = await newCard('before')
    await purchase(card, '2026-06-10', 120)
    const plain = await project('2026-07-31')
    await installmentPlan(card, '2026-07-05', 60)
    await schedule(card, '2026-07-05', 75)
    const { milestones, monthly_series } = await project('2026-07-31')
    expect(milestones.map((row) => [row.due_date, row.total_due])).toEqual([['2026-07-05', 255]])
    const july = (rows: typeof monthly_series) => rows.find((row) => row.month_key === '2026-07')!
    expect(july(plain.monthly_series).total_payments_due).toBe(120)
    expect(july(monthly_series).total_payments_due).toBe(255)
    expect(july(monthly_series).debt_items.reduce((sum, item) => sum + (item.payment_amount ?? 0), 0)).toBe(255)
  })

  it('Simular adds the cuotas without dropping the usual spending of the card', async () => {
    const { loadSimulationBaseline, loadSimulationWallets } = await import(
      '@/lib/finance/purchase-simulation/purchase-simulation.service'
    )
    const card = await newCard('before')
    await purchase(card, '2026-06-10', 120)
    await schedule(card, '2026-10-05', 75)
    const wallets = await loadSimulationWallets(owner)
    const { flows, card_consumption } = await asSystem(() =>
      loadSimulationBaseline(owner, wallets, '2026-11-10'),
    )
    expect(card_consumption).toMatchObject([{ amount: 120 }])
    expect(flows.filter((flow) => flow.date === '2026-10-05').map((flow) => [flow.kind, flow.amount])).toEqual([
      ['card', 75],
      ['consumption', 120],
    ])
  })

  it('Análisis asks this month for what was paid plus what the Panel still asks for', async () => {
    const card = await newCard('after')
    await purchase(card, '2026-05-20', 660)
    await pay(card, '2026-06-18', 100)
    const paidOff = await newCard('after', { amount: 0 })
    await pay(paidOff, '2026-06-18', 40)
    await asSystem(async () => {
      const loan = (payment_source: 'WALLET' | 'PAYROLL_DEDUCTION', days: string[]) =>
        prisma.loan.create({
          data: {
            ...owner,
            name: payment_source,
            lender: 'Banco',
            principal_amount: 300,
            payment_amount: 100,
            payment_count: days.length,
            frequency: 'MONTHLY',
            type: 'PERSONAL',
            payment_source,
            start_date: parseCalendarDate(days[0]!),
            payments: {
              create: days.map((day, index) => ({ sequence: index + 1, due_date: parseCalendarDate(day), amount: 100 })),
            },
          },
        })
      // Late, this month, and the next one.
      await loan('WALLET', ['2026-05-25', '2026-06-25', '2026-07-25'])
      // Payroll counts on its own month.
      await loan('PAYROLL_DEDUCTION', ['2026-05-25', '2026-06-05', '2026-06-25'])
    })
    expect(await asked(card, 'after', 6)).toEqual(both(560))
    const { monthly_series } = await project('2026-07-31')
    const june = monthly_series.find((row) => row.month_key === '2026-06')!
    const amounts = june.debt_items.map((item) => item.payment_amount ?? 0)
    expect(amounts.sort((a, b) => b - a)).toEqual([660, 200, 200, 40])
  })

  it('the cuotas of a statement leave the Cuotas tab when it is paid, whatever cycle is shown', async () => {
    const card = await newCard('after')
    await purchase(card, '2026-04-20', 90, [1, 6])
    await purchase(card, '2026-05-20', 90, [2, 6])
    expect(await asked(card, 'after', 6)).toEqual(both(90))
    expect((await page(card, 'after', 6)).paid_statement).toBeNull()
    await pay(card, '2026-06-18', 90)
    const settled = { statement_end: '2026-06-05', cycle_end: '2026-07-05', remaining: 0 }
    for (const month of [5, 6, 8]) {
      const shown = await page(card, 'after', month)
      expect(shown.paid_statement).toEqual(settled)
      // Cuotas 1 and 2 are one purchase: only the latest one counts what is left.
      expect(shown.installment_active_purchases.map((row) => row.credit_installment_current)).toEqual([2])
    }
  })

  it('a partial payment lowers the cuotas of the Cuotas tab', async () => {
    const card = await newCard('after')
    await purchase(card, '2026-04-20', 90, [1, 6])
    await pay(card, '2026-06-18', 30)
    expect(await asked(card, 'after', 6)).toEqual(both(60))
    const shown = await page(card, 'after', 6)
    expect(shown.paid_statement).toEqual({ statement_end: '2026-06-05', cycle_end: '2026-07-05', remaining: 60 })
    const { sumUpcomingMsi } = await import('@/lib/finance/credit-card-upcoming-payments-chart')
    expect(
      sumUpcomingMsi({
        installmentActivePurchases: shown.installment_active_purchases,
        cutoffDay: shown.cutoff_day,
        dueDay: shown.due_day,
        paidStatement: shown.paid_statement,
        scheduledPayments: [],
        installmentPlans: [],
        fromMonthKey: '2026-06',
      }),
    ).toBe(60 + 4 * 90)
  })

  it("Claude's commitments lower a plan cuota that was paid in part, or declared $0", async () => {
    const card = await newCard('after')
    await purchase(card, '2026-05-20', 100)
    await installmentPlan(card, '2026-06-20', 60)
    const listed = async () => {
      const { items, period_total } = await commitments.listUpcomingCommitments({
        ownerFilter: owner,
        year: 2026,
        month: 6,
      })
      expect(both(period_total)).toEqual(await asked(card, 'after', 6))
      return items.map((item) => [item.type, item.amount])
    }
    expect(await listed()).toEqual([['msi', 60], ['revolving', 100]])
    await pay(card, '2026-06-18', 70)
    expect(await listed()).toEqual([['msi', 60], ['revolving', 30]])
    await pay(card, '2026-06-19', 50)
    expect(await listed()).toEqual([['msi', 40]])
    await pay(card, '2026-06-19', 40)
    expect(await listed()).toEqual([])
  })

  it("Claude's commitments show a late loan once, on its own date, only when the range has today", async () => {
    await asSystem(async () => {
      for (const [payment_source, days] of [
        ['WALLET', ['2026-04-25', '2026-05-25', '2026-06-16', '2026-06-25']],
        ['PAYROLL_DEDUCTION', ['2026-05-26']],
      ] as const) {
        await prisma.loan.create({
          data: {
            ...owner,
            name: payment_source,
            lender: 'Banco',
            principal_amount: 400,
            payment_amount: 100,
            payment_count: days.length,
            frequency: 'MONTHLY',
            type: 'PERSONAL',
            payment_source,
            start_date: parseCalendarDate(days[0]!),
            payments: {
              create: days.map((day, index) => ({ sequence: index + 1, due_date: parseCalendarDate(day), amount: 100 })),
            },
          },
        })
      }
    })
    const listed = async (from: string, to: string, period?: 'FIRST' | 'SECOND') =>
      (await commitments.listUpcomingCommitments({ ownerFilter: owner, from, to, period })).items.map((item) =>
        item.overdue ? `${item.date} vencido` : item.date,
      )
    const late = ['2026-04-25 vencido', '2026-05-25 vencido', '2026-06-16 vencido']
    expect(await listed('2026-06-01', '2026-06-30')).toEqual([...late, '2026-06-25'])
    expect(await listed('2026-06-20', '2026-06-22')).toEqual(late)
    expect(await listed('2026-04-01', '2026-06-30')).toEqual([...late.slice(0, 2), '2026-05-26', late[2], '2026-06-25'])
    expect(await listed('2026-06-01', '2026-06-30', 'FIRST')).toEqual([])
    expect(await listed('2026-06-01', '2026-06-30', 'SECOND')).toEqual([...late, '2026-06-25'])
    expect(await listed('2026-05-01', '2026-05-31')).toEqual(['2026-05-26'])
  })

  describe('paid off early', () => {
    const debt = async (card: number) =>
      Number((await prisma.wallet.findUniqueOrThrow({ where: { id: card } })).amount)

    it('a purchase a meses stops being asked for, everywhere, and the debt stays', async () => {
      const { settleInstallmentPurchase } = await import('@/lib/finance/credit-card.service')
      const { getLiquidityDebtBreakdown } = await import('@/lib/finance/liquidity-debt-breakdown.service')
      const card = await newCard('after')
      await purchase(card, '2026-04-20', 90, [1, 6], 'Pantalla 1 de 6')
      const last = await purchase(card, '2026-05-20', 90, [2, 6], 'Pantalla 2 de 6')
      expect(await asked(card, 'after', 7)).toEqual(both(90))
      await asSystem(() => settleInstallmentPurchase(card, owner, last.id))
      // The cuota that was charged is still owed; the next ones are not.
      expect(await asked(card, 'after', 6)).toEqual(both(90))
      expect((await asked(card, 'after', 7)).panel).toBe(0)
      expect((await page(card, 'after', 6)).installment_active_purchases).toEqual([])
      const { milestones } = await project('2026-09-30')
      expect(milestones.map((row) => row.due_date)).toEqual(['2026-06-20'])
      expect(JSON.stringify(await getLiquidityDebtBreakdown(owner))).not.toContain('Pantalla')
      expect(await debt(card)).toBe(5000)
    })

    it('a plan stops being asked for and the debt stays', async () => {
      const { settleInstallmentPlan } = await import('@/lib/finance/credit-card-installment-plan.service')
      const card = await newCard('after')
      const plan = await installmentPlan(card, '2026-07-20', 60)
      expect(await asked(card, 'after', 7)).toEqual(both(60))
      const settled = await asSystem(() => settleInstallmentPlan(plan.id, card, owner))
      expect(settled).toMatchObject({ status: 'COMPLETED', remainingBalance: 0 })
      expect((await asked(card, 'after', 7)).panel).toBe(0)
      expect(await debt(card)).toBe(5000)
    })

    // Month of each statement by due day; the last two are today's and the next one.
    describe.each([
      { kind: 'after' as const, bought: '2026-01-10', past: [3, 4, 5], open: [6, 7] },
      { kind: 'before' as const, bought: '2026-01-10', past: [3, 4, 5, 6], open: [7, 8] },
    ])('statements already past keep their cuotas: $kind', ({ kind, bought, past, open }) => {
      const due = (month: number) => `2026-${String(month).padStart(2, '0')}-${String(DAYS[kind].due).padStart(2, '0')}`
      const all = async (card: number, months: readonly number[]) => {
        const amounts = []
        for (const month of months) amounts.push(await asked(card, kind, month))
        return amounts
      }
      const listed = async (month: number) => {
        const { items } = await commitments.listUpcomingCommitments({
          ownerFilter: owner,
          from: `2026-0${month}-01`,
          to: `2026-0${month}-28`,
        })
        return items.reduce((sum, item) => sum + (item.amount ?? 0), 0)
      }
      const listedAll = async (months: readonly number[]) => {
        const amounts = []
        for (const month of months) amounts.push(await listed(month))
        return amounts
      }
      const cuotasTab = async (card: number) => {
        const { sumUpcomingMsi } = await import('@/lib/finance/credit-card-upcoming-payments-chart')
        const statement = await page(card, kind, open[0]!)
        return sumUpcomingMsi({
          installmentActivePurchases: statement.installment_active_purchases,
          scheduledPayments: [],
          installmentPlans: [],
          fromMonthKey: TODAY.slice(0, 7),
          paidStatement: statement.paid_statement,
          cutoffDay: DAYS[kind].cutoff,
          dueDay: DAYS[kind].due,
        })
      }

      it('a purchase', async () => {
        const { settleInstallmentPurchase } = await import('@/lib/finance/credit-card.service')
        const card = await newCard(kind)
        const row = await purchase(card, bought, 500, [1, 9], 'Pantalla 1 de 9')
        const before = await listedAll(past)
        expect(await all(card, past)).toEqual(past.map(() => both(500)))
        expect(await all(card, open)).toEqual(open.map(() => both(500)))
        expect(await cuotasTab(card)).toBeGreaterThan(0)

        await asSystem(() => settleInstallmentPurchase(card, owner, row.id))
        expect(await all(card, past)).toEqual(past.map(() => both(500)))
        expect((await all(card, open)).map(({ page: amount, panel }) => [amount ?? 0, panel])).toEqual(open.map(() => [0, 0]))
        expect(await listedAll(past)).toEqual(before)
        expect(await listedAll(open)).toEqual([0, 0])
        expect(await cuotasTab(card)).toBe(0)
        expect((await project('2026-09-30')).milestones).toEqual([])
        // The number the user wrote stays.
        expect(await prisma.expense.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
          credit_installment_current: 1,
        })

        // A month later the answer is the same: only the day it was marked counts.
        vi.setSystemTime(new Date('2026-07-25T18:00:00Z'))
        try {
          expect(await all(card, past)).toEqual(past.map(() => both(500)))
          expect((await all(card, open)).map(({ page: amount, panel }) => [amount ?? 0, panel])).toEqual(open.map(() => [0, 0]))
        } finally {
          vi.setSystemTime(new Date(`${TODAY}T18:00:00Z`))
        }
      })

      it('a plan', async () => {
        const { settleInstallmentPlan, updateInstallmentPlan } = await import(
          '@/lib/finance/credit-card-installment-plan.service'
        )
        const card = await newCard(kind)
        const months = [...past, ...open]
        const plan = await asSystem(() =>
          prisma.creditCardInstallmentPlan.create({
            data: {
              ...owner,
              credit_card_wallet_id: card,
              name: 'Laptop',
              installment_amount: 60,
              total_installments: months.length,
              already_in_card_balance: true,
              payments: {
                create: months.map((month, index) => ({
                  sequence: index + 1,
                  due_date: parseCalendarDate(due(month)),
                  amount: 60,
                })),
              },
            },
          }),
        )
        const before = await listedAll(past)
        expect(await all(card, months)).toEqual(months.map(() => both(60)))

        await asSystem(() => settleInstallmentPlan(plan.id, card, owner))
        const check = async () => {
          expect(await all(card, past)).toEqual(past.map(() => both(60)))
          expect((await all(card, open)).map(({ page: amount, panel }) => [amount ?? 0, panel])).toEqual(open.map(() => [0, 0]))
          expect(await listedAll(past)).toEqual(before)
          expect(await listedAll(open)).toEqual([0, 0])
          expect((await project('2026-09-30')).milestones).toEqual([])
        }
        await check()
        // Editing it rewrites its cuotas; the past ones stay as they were.
        await asSystem(() =>
          updateInstallmentPlan(plan.id, card, owner, {
            name: 'Laptop',
            installment_amount: 60,
            total_installments: months.length + 1,
            paid_installments: months.length,
            already_in_card_balance: true,
            next_due_date: '2026-09-20',
          }),
        )
        expect(await all(card, past)).toEqual(past.map(() => both(60)))
      })
    })

    describe('bought again, and undo', () => {
      /** Every figure that reads the cuotas: Panel, card page, Cuotas tab, liquidity, debt and Claude. */
      const everything = async (card: number) => {
        const { sumUpcomingMsi } = await import('@/lib/finance/credit-card-upcoming-payments-chart')
        const { getLiquidityDebtBreakdown } = await import('@/lib/finance/liquidity-debt-breakdown.service')
        const { listInstallmentPlansForCard } = await import('@/lib/finance/credit-card-installment-plan.service')
        const statement = await page(card, 'after', 7)
        const months = []
        for (const month of [5, 6, 7, 8, 9]) months.push(await asked(card, 'after', month))
        const { milestones, monthly_series } = await project('2026-12-31')
        return {
          months,
          cuotas: statement.installment_active_purchases.map((row) => row.id),
          saldoMsi: sumUpcomingMsi({
            installmentActivePurchases: statement.installment_active_purchases,
            scheduledPayments: [],
            installmentPlans: [],
            fromMonthKey: TODAY.slice(0, 7),
            paidStatement: statement.paid_statement,
            cutoffDay: DAYS.after.cutoff,
            dueDay: DAYS.after.due,
          }),
          plans: await listInstallmentPlansForCard(card, owner),
          liquidity: milestones.map((row) => [row.due_date, row.total_due]),
          monthly: monthly_series.map((row) => [row.month_key, row.total_payments_due]),
          breakdown: await getLiquidityDebtBreakdown(owner),
          claude: (await commitments.listUpcomingCommitments({ ownerFilter: owner, from: '2026-06-01', to: '2026-10-31' })).items,
          debt: await debt(card),
        }
      }
      const settledList = async (card: number) => {
        const { listSettledInstallments } = await import('@/lib/finance/card-settled-installments.service')
        return listSettledInstallments(card, owner)
      }

      it('the same purchase after marking the first one is asked for on its own', async () => {
        const { settleInstallmentPurchase } = await import('@/lib/finance/credit-card.service')
        const { getLiquidityDebtBreakdown } = await import('@/lib/finance/liquidity-debt-breakdown.service')
        const card = await newCard('after')
        await purchase(card, '2026-04-20', 90, [1, 6], 'Pantalla 1 de 6')
        const last = await purchase(card, '2026-05-20', 90, [2, 6], 'Pantalla 2 de 6')
        await asSystem(() => settleInstallmentPurchase(card, owner, last.id))
        const past = await asked(card, 'after', 5)
        // Closes 5 jul, due 20 jul.
        const again = await purchase(card, '2026-06-20', 90, [1, 6], 'Pantalla 1 de 6')
        const shown = await everything(card)
        expect(shown.cuotas).toEqual([again.id])
        // The statement of 5 jul has it as a charge; the next ones project it.
        expect(await asked(card, 'after', 5)).toEqual(past)
        expect(await asked(card, 'after', 7)).toEqual(both(90))
        expect(await asked(card, 'after', 8)).toEqual(both(90))
        expect(await asked(card, 'after', 9)).toEqual(both(90))
        expect(shown.saldoMsi).toBe(5 * 90)
        expect(shown.liquidity).toContainEqual(['2026-08-20', 90])
        expect(shown.claude.filter((item) => item.date === '2026-08-20').map((item) => item.amount)).toEqual([90])
        const accounts = JSON.stringify(await getLiquidityDebtBreakdown(owner))
        expect(accounts.match(/Pantalla/g)).toHaveLength(1)
        // A late month of the first one, with its own date, changes nothing ahead.
        await purchase(card, '2026-06-19', 90, [3, 6], 'Pantalla 3 de 6')
        expect((await everything(card)).cuotas).toEqual([again.id])
        expect(await asked(card, 'after', 9)).toEqual(both(90))
      })

      it('undo of a purchase returns every total', async () => {
        const { settleInstallmentPurchase, undoSettleInstallmentPurchase } = await import('@/lib/finance/credit-card.service')
        const card = await newCard('after')
        await purchase(card, '2026-04-20', 90, [1, 6], 'Pantalla 1 de 6')
        const last = await purchase(card, '2026-05-20', 90, [2, 6], 'Pantalla 2 de 6')
        const before = await everything(card)
        await asSystem(() => settleInstallmentPurchase(card, owner, last.id))
        expect(await settledList(card)).toEqual([
          { kind: 'purchase', id: last.id, name: 'Pantalla 2 de 6', monthlyAmount: 90, settledOn: TODAY },
        ])
        expect(await everything(card)).not.toEqual(before)
        await expect(
          asSystem(() => undoSettleInstallmentPurchase(card, { user_id: owner.user_id + 1, house_id: null }, last.id)),
        ).rejects.toThrow()
        await asSystem(() => undoSettleInstallmentPurchase(card, owner, last.id))
        expect(await everything(card)).toEqual(before)
        expect(await settledList(card)).toEqual([])
      })

      it('undo with the same purchase bought again keeps both', async () => {
        const { settleInstallmentPurchase, undoSettleInstallmentPurchase } = await import('@/lib/finance/credit-card.service')
        const card = await newCard('after')
        const first = await purchase(card, '2026-04-20', 90, [1, 6])
        await asSystem(() => settleInstallmentPurchase(card, owner, first.id))
        const again = await purchase(card, '2026-06-20', 90, [1, 6])
        expect(await asked(card, 'after', 8)).toEqual(both(90))
        await asSystem(() => undoSettleInstallmentPurchase(card, owner, first.id))
        expect((await everything(card)).cuotas.sort()).toEqual([first.id, again.id].sort())
        expect(await asked(card, 'after', 8)).toEqual(both(180))
      })

      it('undo of a plan returns every total, and the cuota a payment covered stays paid', async () => {
        const { settleInstallmentPlan, undoSettleInstallmentPlan } = await import(
          '@/lib/finance/credit-card-installment-plan.service'
        )
        const card = await newCard('after')
        const payment = await pay(card, '2026-05-18', 60)
        const plan = await asSystem(() =>
          prisma.creditCardInstallmentPlan.create({
            data: {
              ...owner,
              credit_card_wallet_id: card,
              name: 'Laptop',
              installment_amount: 60,
              total_installments: 5,
              paid_installments: 2,
              already_in_card_balance: true,
              payments: {
                create: [4, 5, 6, 7, 8].map((month, index) => ({
                  sequence: index + 1,
                  due_date: parseCalendarDate(`2026-0${month}-20`),
                  amount: 60,
                  // Cuota 1 was paid before the app; cuota 2 with the payment.
                  status: index < 2 ? ('PAID' as const) : ('SCHEDULED' as const),
                  paid_at: index < 2 ? parseCalendarDate('2026-05-18') : null,
                  credit_card_payment_id: index === 1 ? payment.id : null,
                })),
              },
            },
          }),
        )
        const rows = () =>
          prisma.creditCardInstallmentPlanPayment.findMany({
            where: { plan_id: plan.id },
            orderBy: { sequence: 'asc' },
            select: { status: true, paid_at: true, settled_at: true, credit_card_payment_id: true, amount: true },
          })
        const before = await everything(card)
        const rowsBefore = await rows()
        await asSystem(() => settleInstallmentPlan(plan.id, card, owner))
        expect(await settledList(card)).toEqual([
          { kind: 'plan', id: plan.id, name: 'Laptop', monthlyAmount: 60, settledOn: TODAY },
        ])
        expect(await everything(card)).not.toEqual(before)
        await expect(
          asSystem(() => undoSettleInstallmentPlan(plan.id, card, { user_id: owner.user_id + 1, house_id: null })),
        ).rejects.toThrow()
        const reopened = await asSystem(() => undoSettleInstallmentPlan(plan.id, card, owner))
        expect(reopened).toMatchObject({ status: 'ACTIVE', paidInstallments: 2, remainingBalance: 180 })
        expect(await everything(card)).toEqual(before)
        expect(await rows()).toEqual(rowsBefore)
        expect(await settledList(card)).toEqual([])
        // Nothing left to undo.
        await expect(asSystem(() => undoSettleInstallmentPlan(plan.id, card, owner))).rejects.toThrow()
      })
    })

    it('someone else cannot mark it', async () => {
      const { settleInstallmentPurchase } = await import('@/lib/finance/credit-card.service')
      const card = await newCard('after')
      const row = await purchase(card, '2026-05-20', 90, [2, 6])
      await expect(
        asSystem(() => settleInstallmentPurchase(card, { user_id: owner.user_id + 1, house_id: null }, row.id)),
      ).rejects.toThrow()
    })
  })

  describe('a payment dated outside its statement', () => {
    it('before the cutoff, registered in the quincena of the due day', async () => {
      const card = await newCard('early')
      await purchase(card, '2026-05-10', 200) // due 20 may
      await purchase(card, '2026-06-10', 120) // closes 17 jun, due 20 jun
      await payInQuincena(card, '2026-06-16', 50, '6-SECOND')
      expect(await asked(card, 'early', 5)).toEqual(both(200))
      expect(await asked(card, 'early', 6)).toEqual(both(70))
      const views = await plans.getCreditCardPaymentPlanViews(owner, card)
      expect(views.find((view) => view.month === 6)?.effectiveAmount).toBe(70)
      const { milestones } = await project('2026-06-30')
      expect(milestones.map((row) => [row.due_date, row.total_due])).toEqual([['2026-06-20', 70]])
    })

    it('after the next cutoff, registered in the quincena of the due day', async () => {
      const card = await newCard('late')
      await purchase(card, '2026-05-01', 120) // due 5 jun
      await purchase(card, '2026-06-01', 200) // due 5 jul
      await payInQuincena(card, '2026-06-10', 50, '6-FIRST')
      expect(await asked(card, 'late', 6)).toEqual(both(70))
      expect(await asked(card, 'late', 7)).toEqual(both(200))
      const { milestones } = await project('2026-07-10')
      expect(milestones.map((row) => [row.due_date, row.total_due])).toEqual([['2026-07-05', 200]])
    })

    it('lowers the open-cycle estimate once', async () => {
      const card = await newCard('late')
      await purchase(card, '2026-06-08', 300) // open cycle: estimate for 5 jul
      expect(await asked(card, 'late', 7)).toEqual(both(300))
      await payInQuincena(card, '2026-07-08', 100, '7-FIRST')
      expect(await asked(card, 'late', 7)).toEqual(both(200))
    })

    it('without an expense, or in a quincena where the card is not due, follows its day', async () => {
      const card = await newCard('late')
      await purchase(card, '2026-05-01', 120)
      await purchase(card, '2026-06-01', 200)
      await pay(card, '2026-06-10', 50)
      await payInQuincena(card, '2026-06-18', 30, '6-SECOND')
      expect(await asked(card, 'late', 6)).toEqual(both(120))
      expect(await asked(card, 'late', 7)).toEqual(both(120))
    })

    it('a cuota it covered goes with it', async () => {
      const card = await newCard('late')
      await purchase(card, '2026-05-01', 120)
      await purchase(card, '2026-06-01', 200)
      const cuota = await schedule(card, '2026-06-05', 75)
      const payment = await payInQuincena(card, '2026-06-10', 75, '6-FIRST')
      await asSystem(() =>
        prisma.creditCardScheduledPayment.update({
          where: { id: cuota.id },
          data: { status: 'PAID', credit_card_payment_id: payment.id },
        }),
      )
      expect(await asked(card, 'late', 6)).toEqual(both(120))
      expect(await asked(card, 'late', 7)).toEqual(both(200))
    })
  })
})
