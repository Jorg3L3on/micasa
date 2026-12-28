import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

type Names = { count: number; names: string[] }
type Created = { expenses: Names; incomes: Names }
const NOTHING: Created = { expenses: { count: 0, names: [] }, incomes: { count: 0, names: [] } }

/** "Regenerar desde plantillas" only adds what is missing: no row is deleted or edited, no balance moves. */
describe.skipIf(!DB_URL)('regenerate a quincena from templates (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let expenses: typeof import('@/lib/finance/expense.service')
  let fortnights: typeof import('@/lib/finance/fortnight.service')
  let route: typeof import('@/app/api/fortnights/[id]/regenerate-from-templates/route')
  let q: Awaited<ReturnType<typeof newQuincena>>

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

  /** March 1–14 with a debit wallet of 5000 and a card that owes 1000. */
  const newQuincena = () =>
    asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Regenera', email: `regen-${randomUUID()}@example.test`, password: 'x' },
      })
      const own = { user_id: user.id }
      const debit = await prisma.wallet.create({ data: { name: 'Débito', type: 'DEBIT_CARD', amount: 5000, ...own } })
      const card = await prisma.wallet.create({
        data: { name: 'Tarjeta', type: 'CREDIT_CARD', amount: 1000, credit_limit: 90000, cutoff_day: 10, due_day: 3, ...own },
      })
      const category = await prisma.category.create({ data: { name: 'Hogar', ...own } })
      const fortnight = await prisma.fortnight.create({
        data: {
          label: 'Q1 marzo', year: 2026, month: 3, period: 'FIRST', closed: false,
          start_date: new Date('2026-02-28T12:00:00Z'), end_date: new Date('2026-03-14T12:00:00Z'), ...own,
        },
      })
      return { userId: user.id, own, debitId: debit.id, cardId: card.id, categoryId: category.id, fortnightId: fortnight.id }
    })

  const expenseTemplate = (name: string, amount = 100) =>
    asSystem(() =>
      prisma.expenseTemplate.create({
        data: { name, suggested_amount: amount, category_id: q.categoryId, wallet_id: q.debitId, applies_first_fortnight: true, ...q.own },
      }),
    )
  const incomeTemplate = (name: string, amount = 3000) =>
    asSystem(() =>
      prisma.incomeTemplate.create({ data: { name, suggested_amount: amount, applies_first_fortnight: true, ...q.own } }),
    )
  /** A pending expense that came from a template. */
  const generated = async (name: string, data: { amount?: number; wallet_id?: number } = {}) => {
    const template = await expenseTemplate(name)
    return asSystem(() =>
      prisma.expense.create({
        data: {
          description: name, amount: 100, category_id: q.categoryId, wallet_id: q.debitId,
          fortnight_id: q.fortnightId, expense_template_id: template.id, ...q.own, ...data,
        },
      }),
    )
  }
  const pay = (id: number) =>
    asSystem(() => expenses.toggleExpensePaid({ id, paid: true, ownerFilter: { user_id: q.userId, house_id: null } }))

  const rows = () =>
    Promise.all([
      prisma.expense.findMany({ where: { fortnight_id: q.fortnightId }, orderBy: { id: 'asc' } }),
      prisma.income.findMany({ where: { fortnight_id: q.fortnightId }, orderBy: { id: 'asc' } }),
      prisma.wallet.findMany({ where: { user_id: q.userId }, orderBy: { id: 'asc' }, select: { id: true, amount: true } }),
    ]).then((r) => JSON.parse(JSON.stringify(r)))

  const viaRoute = async (): Promise<Created> => {
    const res = await route.POST(
      new NextRequest(
        `http://localhost/api/fortnights/${q.fortnightId}/regenerate-from-templates?ownerType=user&ownerId=${q.userId}`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ id: String(q.fortnightId) }) },
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    return { expenses: body.expensesCreated, incomes: body.incomeCreated }
  }
  /** What the MCP tool calls. */
  const viaService = async (): Promise<Created> => {
    const result = await asSystem(() =>
      fortnights.regenerateFortnightFromTemplatesForOwner(q.fortnightId, { user_id: q.userId, house_id: null }),
    )
    return { expenses: result.expenses_created, incomes: result.income_created }
  }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    expenses = await import('@/lib/finance/expense.service')
    fortnights = await import('@/lib/finance/fortnight.service')
    route = await import('@/app/api/fortnights/[id]/regenerate-from-templates/route')
  })
  beforeEach(async () => {
    q = await newQuincena()
    auth.mockResolvedValue({ user: { id: String(q.userId), name: 'Regenera', email: 'r@example.test' }, sid: randomUUID() })
  })
  afterAll(async () => {
    await closeTestPool()
    await prisma?.$disconnect()
  })

  describe.each([
    ['the route', viaRoute],
    ['the MCP service', viaService],
  ])('through %s', (_name, regenerate) => {
    it('keeps paid, unpaid, received and pending rows, and the balances', async () => {
      const paidDebit = await generated('Internet')
      const paidCard = await generated('Streaming', { wallet_id: q.cardId, amount: 250 })
      await generated('Luz', { amount: 777 }) // pending, amount edited by hand
      await pay(paidDebit.id)
      await pay(paidCard.id)
      const [salary, bonus] = [await incomeTemplate('Nómina'), await incomeTemplate('Vales')]
      await asSystem(async () => {
        const base = { fortnight_id: q.fortnightId, received_at: new Date('2026-03-01T12:00:00Z'), ...q.own }
        await prisma.income.create({
          data: { ...base, amount: 3000, income_template_id: salary.id, wallet_id: q.debitId, wallet_credited: true },
        })
        await prisma.wallet.update({ where: { id: q.debitId }, data: { amount: { increment: 3000 } } })
        await prisma.income.create({ data: { ...base, amount: 450, income_template_id: bonus.id } })
      })
      const before = await rows()
      expect(before[2].map((w: { amount: string }) => Number(w.amount))).toEqual([7900, 1250])

      expect(await regenerate()).toEqual(NOTHING)
      expect(await rows()).toEqual(before)
    })

    it('adds only the missing templates, as pending rows, once', async () => {
      const paid = await generated('Internet')
      await pay(paid.id)
      await expenseTemplate('Agua', 180)
      await incomeTemplate('Nómina')
      const [, , walletsBefore] = await rows()

      expect(await regenerate()).toEqual({
        expenses: { count: 1, names: ['Agua'] },
        incomes: { count: 1, names: ['Nómina'] },
      })
      const after = await rows()
      expect(after[0]).toEqual([
        expect.objectContaining({ id: paid.id, is_paid: true }),
        expect.objectContaining({ description: 'Agua', amount: '180', is_paid: false }),
      ])
      expect(after[1]).toEqual([expect.objectContaining({ amount: '3000', wallet_credited: false })])
      expect(after[2]).toEqual(walletsBefore)

      expect(await regenerate()).toEqual(NOTHING)
      expect(await rows()).toEqual(after)
    })

    it('creates no duplicates when two requests run at the same time', async () => {
      await expenseTemplate('Agua')
      await incomeTemplate('Nómina')
      await Promise.all([regenerate(), regenerate(), regenerate()])
      const [expenseRows, incomeRows] = await rows()
      expect(expenseRows).toHaveLength(1)
      expect(incomeRows).toHaveLength(1)
    })

    it('keeps rows linked to a transfer, a card payment and a loan payment', async () => {
      const [transfer, cardPayment, loanPayment] = [
        await generated('Aporte a casa'),
        await generated('Pago tarjeta'),
        await generated('Préstamo'),
      ]
      for (const row of [transfer, cardPayment, loanPayment]) await pay(row.id)
      await asSystem(async () => {
        const house = await prisma.house.create({ data: { name: 'Casa', owner_id: q.userId } })
        await prisma.transfer.create({
          data: { type: 'USER_TO_HOUSE', amount: 100, user_id: q.userId, house_id: house.id, user_expense_id: transfer.id },
        })
        await prisma.creditCardPayment.create({
          data: {
            amount: 100, paid_at: new Date('2026-03-05T12:00:00Z'), credit_card_wallet_id: q.cardId,
            source_wallet_id: q.debitId, expense_id: cardPayment.id, ...q.own,
          },
        })
        const loan = await prisma.loan.create({
          data: {
            name: 'Préstamo', lender: 'Banco', type: 'PERSONAL', principal_amount: 1000, payment_amount: 100, payment_count: 1,
            frequency: 'MONTHLY', start_date: new Date('2026-03-05T12:00:00Z'), payment_source: 'WALLET', ...q.own,
            payments: { create: { sequence: 1, amount: 100, due_date: new Date('2026-03-05T00:00:00Z'), status: 'PAID' } },
          },
          include: { payments: true },
        })
        await prisma.expense.update({ where: { id: loanPayment.id }, data: { loan_payment_id: loan.payments[0]!.id } })
      })
      const before = await rows()

      expect(await regenerate()).toEqual(NOTHING)
      expect(await rows()).toEqual(before)
      expect(await prisma.transfer.count({ where: { user_expense_id: transfer.id } })).toBe(1)
      expect(await prisma.creditCardPayment.count({ where: { expense_id: cardPayment.id } })).toBe(1)
    })
  })
})
