import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate, startOfCalendarDay } from '@/lib/calendar-dates'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * Card: corte 15, pago 5. Today is 20 jun, so the live statement is 16 may – 15 jun
 * (due 5 jul). Going back opens older ones:
 *   PAST: statement 16 mar – 15 abr, due 5 may; the next cycle is 16 abr – 15 may.
 */
const TODAY = '2026-06-20'
const PAST = '2026-04-15'

describe.skipIf(!DB_URL)('a past cycle of a card (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let service: typeof import('@/lib/finance/credit-card-statement.service')
  let card: Awaited<ReturnType<typeof newCard>>

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

  const newCard = () =>
    asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Ciclos', email: `past-${randomUUID()}@example.test`, password: 'x' },
      })
      const owner = { user_id: user.id, house_id: null }
      const wallet = await prisma.wallet.create({
        data: { ...owner, name: 'Tarjeta', type: 'CREDIT_CARD', amount: 5000, credit_limit: 90000, cutoff_day: 15, due_day: 5 },
      })
      const category = await prisma.category.create({ data: { ...owner, name: 'Varios', kind: 'EXPENSE' } })
      const fortnight = await prisma.fortnight.create({
        data: {
          ...owner,
          label: 'Mayo',
          year: 2026,
          month: 5,
          period: 'FIRST',
          start_date: parseCalendarDate('2026-04-30'),
          end_date: parseCalendarDate('2026-05-14'),
        },
      })
      return { owner, id: wallet.id, categoryId: category.id, fortnightId: fortnight.id }
    })

  const purchase = (day: string, amount: number) =>
    asSystem(() =>
      prisma.expense.create({
        data: {
          ...card.owner,
          description: 'Compra',
          amount,
          is_paid: true,
          payment_date: parseCalendarDate(day),
          wallet_id: card.id,
          category_id: card.categoryId,
          fortnight_id: card.fortnightId,
        },
      }),
    )
  const pay = (day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardPayment.create({
        data: { ...card.owner, credit_card_wallet_id: card.id, amount, paid_at: parseCalendarDate(day) },
      }),
    )
  const schedule = (day: string, amount: number) =>
    asSystem(() =>
      prisma.creditCardScheduledPayment.create({
        data: { ...card.owner, credit_card_wallet_id: card.id, amount, due_date: parseCalendarDate(day) },
      }),
    )
  const plan = (amount: number, declaredZero = false) =>
    asSystem(() =>
      prisma.creditCardPaymentPlan.create({
        data: {
          ...card.owner,
          credit_card_wallet_id: card.id,
          fortnight_id: card.fortnightId,
          planned_amount: amount,
          declared_zero: declaredZero,
          anchor_statement_end: parseCalendarDate('2026-04-15'),
        },
      }),
    )
  const view = (asOf?: string) =>
    service.getCreditCardStatementByOwner(card.id, card.owner, asOf ? parseCalendarDate(asOf) : undefined)

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T18:00:00Z`) })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    service = await import('@/lib/finance/credit-card-statement.service')
  })
  beforeEach(async () => {
    card = await newCard()
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  // First and last day of the same cycle: the answer must not depend on the day.
  it.each([PAST, '2026-05-14'])('without charges owes nothing, seen from %s', async (asOf) => {
    await purchase('2026-04-20', 300)
    const statement = await view(asOf)
    expect(statement.statement_due_date).toBe('2026-05-05')
    expect(statement.current_cycle_purchases).toBe(300)
    expect(statement.next_due_payment).toBe(0)
    expect(statement.period_obligation).toMatchObject({ amount: 0, confidence: 'exact' })
  })

  it('without charges does not borrow the minimum or a cuota of a later cycle', async () => {
    await purchase('2026-04-20', 300)
    await schedule('2026-07-05', 650)
    await asSystem(() => prisma.wallet.update({ where: { id: card.id }, data: { minimum_payment: 200 } }))
    const statement = await view(PAST)
    expect(statement.next_due_payment).toBe(0)
    expect(statement.next_due_payment_source).toBeNull()
    expect(statement.statement_due_date).toBe('2026-05-05')
  })

  it('is past from the cutoff day on, when the card already opens on the next cycle', async () => {
    await purchase('2026-05-20', 300)
    vi.setSystemTime(new Date('2026-06-15T18:00:00Z'))
    try {
      expect((await view()).statement_end).toBe('2026-06-15')
      expect((await view('2026-05-15')).next_due_payment).toBe(0)
    } finally {
      vi.setSystemTime(new Date(`${TODAY}T18:00:00Z`))
    }
  })

  it('with its own unpaid charges keeps that amount only', async () => {
    await purchase('2026-04-10', 120)
    await purchase('2026-04-20', 300)
    await pay('2026-05-03', 20)
    const statement = await view(PAST)
    expect(statement.next_due_payment).toBe(100)
    expect(statement.statement_due_date).toBe('2026-05-05')
  })

  it.each([PAST, '2026-05-14'])('keeps its own unpaid cuota, seen from %s', async (asOf) => {
    await schedule('2026-05-05', 75)
    await schedule('2026-07-05', 650)
    const statement = await view(asOf)
    expect(statement.next_due_payment).toBe(75)
    expect(statement.statement_due_date).toBe('2026-05-05')
  })

  it('keeps an imported cuota due the day after the cutoff', async () => {
    // An import stores the due date at 00:00 of its day.
    await asSystem(() =>
      prisma.creditCardScheduledPayment.create({
        data: { ...card.owner, credit_card_wallet_id: card.id, amount: 75, due_date: startOfCalendarDay('2026-04-16') },
      }),
    )
    expect(await view(PAST)).toMatchObject({ next_due_payment: 75, statement_due_date: '2026-04-16' })
  })

  it('already paid owes nothing', async () => {
    await purchase('2026-04-10', 120)
    await purchase('2026-04-20', 300)
    await pay('2026-05-03', 120)
    const statement = await view(PAST)
    expect(statement.next_due_payment).toBe(0)
    expect(statement.payments_applied_to_statement).toBe(120)
  })

  it('keeps a captured amount and a declared zero', async () => {
    await plan(450)
    expect((await view(PAST)).next_due_payment).toBe(450)
    await asSystem(() =>
      prisma.creditCardPaymentPlan.updateMany({
        where: { credit_card_wallet_id: card.id },
        data: { planned_amount: 0, declared_zero: true },
      }),
    )
    const zero = await view(PAST)
    expect(zero.declared_zero).toBe(true)
    expect(zero.next_due_payment).toBe(0)
  })

  describe("today's cycle stays as it was", () => {
    it('estimates from the open cycle when the statement has no charges', async () => {
      await purchase('2026-06-18', 300)
      for (const asOf of [undefined, TODAY]) {
        const statement = await view(asOf)
        expect(statement.next_due_payment).toBe(300)
        expect(statement.period_obligation?.confidence).toBe('estimated')
      }
    })

    it('is missing, not $0, when nothing is known', async () => {
      expect((await view()).period_obligation?.confidence).toBe('missing')
    })

    it('leaves the cuota of a later statement for that statement, like Panel', async () => {
      await schedule('2026-08-05', 650)
      expect((await view()).period_obligation).toMatchObject({ amount: null, confidence: 'missing' })
      expect(await view('2026-07-20')).toMatchObject({ next_due_payment: 650, statement_due_date: '2026-08-05' })
    })
  })
})
