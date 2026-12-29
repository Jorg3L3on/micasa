import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { DB_URL, closeTestPool } from './db-test-utils'

/** What Claude lists as upcoming payments. Today is 20 jun 2026. */
describe.skipIf(!DB_URL)("Claude's upcoming payments (DB)", () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let commitments: typeof import('@/lib/mcp/upcoming-commitments.service')
  let owner: { user_id: number; house_id: null }

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)
  const loan = (days: string[], payment_source: 'WALLET' | 'PAYROLL_DEDUCTION' = 'WALLET', amount = 100) =>
    asSystem(async () => {
      const lender =
        (await prisma.lender.findFirst({ where: owner })) ??
        (await prisma.lender.create({ data: { ...owner, name: 'Banco' } }))
      return prisma.loan.create({
        data: {
          ...owner,
          name: payment_source,
          lender: 'Banco',
          lender_id: lender.id,
          principal_amount: amount * days.length,
          payment_amount: amount,
          payment_count: days.length,
          frequency: 'MONTHLY',
          type: 'PERSONAL',
          payment_source,
          start_date: parseCalendarDate(days[0]!),
          payments: {
            create: days.map((day, index) => ({ sequence: index + 1, due_date: parseCalendarDate(day), amount })),
          },
        },
      })
    })
  const card = (dueDay: number, cutoffDay: number, cuotas: string[]) =>
    asSystem(async () => {
      const wallet = await prisma.wallet.create({
        data: {
          ...owner,
          name: 'Tarjeta',
          type: 'CREDIT_CARD',
          amount: 5000,
          credit_limit: 90000,
          cutoff_day: cutoffDay,
          due_day: dueDay,
        },
      })
      for (const day of cuotas) {
        await prisma.creditCardScheduledPayment.create({
          data: { ...owner, credit_card_wallet_id: wallet.id, amount: 75, due_date: parseCalendarDate(day) },
        })
      }
      return wallet.id
    })
  const listed = async (from: string, to: string, period?: 'FIRST' | 'SECOND') => {
    const { items, period_total } = await commitments.listUpcomingCommitments({ ownerFilter: owner, from, to, period })
    expect(period_total).toBe(items.reduce((sum, item) => sum + (item.amount ?? 0), 0))
    return items.map((item) => [item.date, item.type, item.amount])
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T18:00:00Z') })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    commitments = await import('@/lib/mcp/upcoming-commitments.service')
  })
  beforeEach(async () => {
    const user = await asSystem(() =>
      prisma.user.create({ data: { name: 'Pagos', email: `pagos-${randomUUID()}@example.test`, password: 'x' } }),
    )
    owner = { user_id: user.id, house_id: null }
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  it('a loan due on the last day of the month is in a range that ends that day', async () => {
    await loan(['2026-07-31'])
    expect(await listed('2026-07-01', '2026-07-31')).toEqual([['2026-07-31', 'loan', 100]])
  })

  it('and in the range of one day, and once in a range that goes on', async () => {
    await loan(['2026-07-31'])
    expect(await listed('2026-07-31', '2026-07-31')).toEqual([['2026-07-31', 'loan', 100]])
    expect(await listed('2026-07-01', '2026-08-31')).toEqual([['2026-07-31', 'loan', 100]])
    expect(await listed('2026-07-01', '2026-07-30')).toEqual([])
  })

  it('the last day keeps only its own cuota, not the next one of the lender', async () => {
    await loan(['2026-07-31', '2026-08-10'])
    expect(await listed('2026-07-01', '2026-07-31')).toEqual([['2026-07-31', 'loan', 100]])
    expect(await listed('2026-08-01', '2026-08-31')).toEqual([['2026-08-10', 'loan', 100]])
  })

  it.each([
    ['this month', '2026-06-30', '2026-06'],
    ['next month', '2026-07-30', '2026-07'],
    ['later', '2026-10-30', '2026-10'],
  ])('a card due on day 30, %s', async (_when, day, month) => {
    await card(30, 10, [day])
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
    expect(await listed(`${month}-01`, `${month}-${last}`)).toEqual([[day, 'revolving', 75]])
  })

  it.each([
    ['next month', '2026-07-31', '2026-07'],
    ['later', '2026-10-31', '2026-10'],
  ])('a card due on day 31, %s', async (_when, day, month) => {
    await card(31, 10, [day])
    expect(await listed(`${month}-01`, day)).toEqual([[day, 'revolving', 75]])
    expect(await listed(`${month}-01`, `2026-${String(Number(month.slice(5)) + 1).padStart(2, '0')}-28`)).toEqual([
      [day, 'revolving', 75],
    ])
  })

  it('a wallet loan and a payroll loan of one lender on one day are two payments', async () => {
    await loan(['2026-07-10'], 'WALLET', 100)
    await loan(['2026-07-10'], 'PAYROLL_DEDUCTION', 250)
    expect((await listed('2026-07-01', '2026-07-31')).map((row) => row[2]).sort()).toEqual([100, 250])
    const month = await commitments.listUpcomingCommitmentsForMonth(owner, 2026, 7)
    expect(month.period_total).toBe(350)
  })
  it('two cuotas of one lender in a month are listed each on its day', async () => {
    await loan(['2026-07-05', '2026-07-20'])
    expect(await listed('2026-07-01', '2026-07-31')).toEqual([
      ['2026-07-05', 'loan', 100],
      ['2026-07-20', 'loan', 100],
    ])
    expect(await listed('2026-07-15', '2026-07-31')).toEqual([['2026-07-20', 'loan', 100]])
    expect(await listed('2026-07-01', '2026-07-31', 'SECOND')).toEqual([['2026-07-20', 'loan', 100]])
  })

  it('a card due on the last day that was already paid is not listed', async () => {
    const id = await card(30, 10, ['2026-06-30'])
    await asSystem(() =>
      prisma.creditCardPayment.create({
        data: { ...owner, credit_card_wallet_id: id, amount: 75, paid_at: parseCalendarDate('2026-06-18') },
      }),
    )
    expect(await listed('2026-06-01', '2026-06-30')).toEqual([])
  })
})
