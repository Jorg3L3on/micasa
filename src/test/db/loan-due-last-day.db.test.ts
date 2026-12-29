import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import {
  boundsForViewMode,
  itemsForCalendarDate,
  windowMonths,
  type CalendarViewMode,
} from '@/lib/finance/payments-calendar'
import { getCalendarFortnightRefForYmd, getDaysInCalendarMonth, shiftCalendarMonth } from '@/lib/fortnight-calendar'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * The last day of a month is in the 1ª of the next one, but it is a day of its own
 * month in the Panel's calendar. Today is 20 jun 2026.
 */
describe.skipIf(!DB_URL)('payments due on the last day of a month (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let calendar: typeof import('@/lib/finance/payments-calendar.service')
  let loans: typeof import('@/lib/finance/loan.service')
  let reports: typeof import('@/lib/finance/report-summary.service')
  let fortnights: typeof import('@/lib/fortnights')
  let owner: { user_id: number; house_id: null }

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)
  const quincenaOf = (day: string) =>
    asSystem(async () => {
      const ref = getCalendarFortnightRefForYmd(day)
      return (await fortnights.resolveOrCreateFortnight({ ownerType: 'user', ownerId: owner.user_id, ...ref })).id
    })
  const loan = (days: string[], payment_source: 'WALLET' | 'PAYROLL_DEDUCTION' = 'WALLET') =>
    asSystem(async () => {
      const lender = await prisma.lender.create({ data: { ...owner, name: `Banco ${payment_source}` } })
      return prisma.loan.create({
        data: {
          ...owner,
          name: 'Auto',
          lender: lender.name,
          lender_id: lender.id,
          principal_amount: 100 * days.length,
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
    })
  const month = async (year: number, monthNumber: number) =>
    (await asSystem(() => calendar.listPaymentsCalendarForMonth(owner, year, monthNumber))).items
  /** What the calendar shows on `day`: it asks for every month the view touches. */
  const shownOn = async (day: string, mode: CalendarViewMode, anchor = day) => {
    const bounds = boundsForViewMode(mode, anchor)
    const loaded = await Promise.all(windowMonths(bounds.startYmd, bounds.endYmd).map((m) => month(m.year, m.month)))
    return itemsForCalendarDate(loaded.flat(), day).map((item) => [item.type, item.amount])
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T18:00:00Z') })
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    calendar = await import('@/lib/finance/payments-calendar.service')
    loans = await import('@/lib/finance/loan.service')
    reports = await import('@/lib/finance/report-summary.service')
    fortnights = await import('@/lib/fortnights')
  })
  beforeEach(async () => {
    const user = await asSystem(() =>
      prisma.user.create({ data: { name: 'Último día', email: `ultimo-${randomUUID()}@example.test`, password: 'x' } }),
    )
    owner = { user_id: user.id, house_id: null }
  })
  afterAll(async () => {
    vi.useRealTimers()
    await closeTestPool()
  })

  it('a loan is in the month of its date, for every month end from jun 2026 to mar 2028', async () => {
    const months = Array.from({ length: 22 }, (_, index) => shiftCalendarMonth(2026, 6, index))
    const ends = months.map(
      (m) => `${m.year}-${String(m.month).padStart(2, '0')}-${getDaysInCalendarMonth(m.year, m.month)}`,
    )
    await loan(ends)
    for (const [index, m] of months.entries()) {
      expect((await month(m.year, m.month)).map((item) => item.date)).toEqual([ends[index]])
    }
  })

  // 30 jun 2026 is a tuesday, 31 may 2026 a sunday: that week does not reach the next month.
  it.each(['2026-05-31', '2026-06-30', '2026-12-31'])('a loan due %s is once in the three views', async (day) => {
    await loan([day])
    for (const mode of ['week', 'fortnight', 'month'] as const) {
      expect([mode, await shownOn(day, mode)]).toEqual([mode, [['loan', 100]]])
    }
  })

  it('a payroll loan is there too', async () => {
    await loan(['2026-07-31'], 'PAYROLL_DEDUCTION')
    expect(await shownOn('2026-07-31', 'month')).toEqual([['loan', 100]])
  })

  it('the totals count that loan once, in the 1ª of the next month', async () => {
    await loan(['2026-07-31'])
    await quincenaOf('2026-07-20')
    await quincenaOf('2026-07-31')
    const total = async (monthNumber: number, period: 'FIRST' | 'SECOND') =>
      (await loans.sumPlannerLoanDueForFortnight(owner, 2026, monthNumber, period)).wallet.total
    expect([await total(7, 'FIRST'), await total(7, 'SECOND'), await total(8, 'FIRST'), await total(8, 'SECOND')])
      .toEqual([0, 0, 100, 0])
    const unpaid = async (monthNumber: number) => {
      const quincenas = await Promise.all(
        (['FIRST', 'SECOND'] as const).map((period) =>
          reports.getReportSummary({
            ownerFilter: owner,
            year: '2026',
            month: String(monthNumber),
            period,
            excludeCreditInstallment: true,
          }),
        ),
      )
      return quincenas.reduce((sum, quincena) => sum + quincena.totalUnpaid, 0)
    }
    expect([await unpaid(7), await unpaid(8)]).toEqual([0, 100])
  })

  it('expenses, planned expenses and card cuotas are also on that day, once', async () => {
    const day = '2026-07-31'
    const fortnight_id = await quincenaOf(day)
    await asSystem(async () => {
      const category = await prisma.category.create({ data: { ...owner, name: 'Casa', kind: 'EXPENSE' } })
      const cash = await prisma.wallet.create({ data: { ...owner, name: 'Efectivo', type: 'CASH', amount: 0 } })
      const base = { ...owner, category_id: category.id, wallet_id: cash.id, fortnight_id, is_paid: false }
      await prisma.expense.create({
        data: { ...base, description: 'Con fecha', amount: 11, payment_date: parseCalendarDate(day) },
      })
      await prisma.expense.create({ data: { ...base, description: 'Con día', amount: 12, due_day: 31 } })
      await prisma.expenseTemplate.create({
        data: {
          ...owner,
          name: 'Fijo',
          suggested_amount: 13,
          category_id: category.id,
          wallet_id: cash.id,
          due_day_first_fortnight: 31,
          applies_first_fortnight: true,
          applies_second_fortnight: false,
        },
      })
    })
    for (const mode of ['week', 'fortnight', 'month'] as const) {
      expect((await shownOn(day, mode)).sort()).toEqual([['expense', 11], ['expense', 12], ['template', 13]])
    }
  })
})
