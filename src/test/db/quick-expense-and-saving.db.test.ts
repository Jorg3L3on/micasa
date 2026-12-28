import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { NextRequest } from 'next/server'
import { POST as postExpense } from '@/app/api/expenses/route'
import { PATCH as patchWallet } from '@/app/api/wallets/route'
import { POST as postTransfer } from '@/app/api/wallets/transfers/route'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { getCreditCardStatementByOwner } from '@/lib/finance/credit-card-statement.service'
import prisma from '@/lib/prisma'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'

/** What Agregar gasto, Ahorrar and Ajustar saldo leave in the database, through their routes. */
describe.skipIf(!DB_URL)('quick expense, saving and balance edits (DB)', () => {
  let userId: number
  let owner: { user_id: number; house_id: null }
  let categoryId: number

  type Type = 'CASH' | 'DEBIT_CARD' | 'CREDIT_CARD' | 'DEPARTMENT_STORE_CARD' | 'GOAL'
  const wallet = (type: Type, amount: number, name: string = type) => {
    const isCard = type === 'CREDIT_CARD' || type === 'DEPARTMENT_STORE_CARD'
    return runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const { id } = await prisma.wallet.create({
        data: {
          ...owner, name, type, amount,
          ...(isCard ? { credit_limit: 5000, cutoff_day: 15, due_day: 5 } : {}),
          ...(type === 'GOAL' ? { goal_amount: 9000, goal_due_date: parseCalendarDate('2027-12-01') } : {}),
        },
      })
      return id
    })
  }
  const amountOf = async (id: number) =>
    Number((await prisma.wallet.findUniqueOrThrow({ where: { id } })).amount)
  const call = async (
    handler: (request: NextRequest) => Promise<Response>, path: string, method: string, body: unknown,
  ) => {
    const query = `ownerType=user&ownerId=${userId}`
    const response = await handler(
      new NextRequest(`http://localhost${path}${path.includes('?') ? '&' : '?'}${query}`, {
        method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
      }),
    )
    return { status: response.status, body: await response.json() }
  }

  beforeEach(async () => {
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const email = `quick-${randomUUID()}@example.test`
      userId = (await prisma.user.create({ data: { name: 'Ana', email, password: 'x' } })).id
      owner = { user_id: userId, house_id: null }
      categoryId = (await prisma.category.create({ data: { ...owner, name: 'Súper', kind: 'EXPENSE' } })).id
      auth.mockResolvedValue({ user: { id: String(userId), name: 'Ana', email }, sid: randomUUID() })
    })
  })
  afterAll(closeTestPool)

  describe.each(['CREDIT_CARD', 'DEPARTMENT_STORE_CARD'] as const)('quick expense on %s', (type) => {
    const spend = (cardId: number, extra: Record<string, unknown> = {}) =>
      call(postExpense, '/api/expenses', 'POST', {
        name: 'Súper', categoryId, amount: 300, paymentMethodId: cardId, date: '2026-03-16',
        isPaid: true, isRecurring: false, applyToBothFortnights: false, applyWalletDelta: true, ...extra,
      })
    const statement = (cardId: number) =>
      getCreditCardStatementByOwner(cardId, owner, parseCalendarDate('2026-03-20'))

    it('raises the debt once, in the cycle and the quincena of its date', async () => {
      const cardId = await wallet(type, 1000)
      const { status, body } = await spend(cardId)
      expect(status).toBe(201)
      expect(await amountOf(cardId)).toBe(1300)
      const rows = await prisma.expense.findMany({ where: owner, include: { fortnight: true } })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: body.id, wallet_id: cardId, is_paid: true, wallet_debited: true,
        fortnight: { year: 2026, month: 3, period: 'SECOND' },
      })
      // 16 mar is the first day after the corte of the 15th.
      expect(await statement(cardId)).toMatchObject({ current_cycle_purchases: 300, last_statement_balance: 0 })
    })

    it('goes to the closed statement when it was bought on the corte day', async () => {
      const cardId = await wallet(type, 1000)
      await spend(cardId, { date: '2026-03-15' })
      expect(await statement(cardId)).toMatchObject({ current_cycle_purchases: 0, last_statement_balance: 300 })
    })

    it('leaves the debt alone when the toggle is off, and still belongs to the cycle', async () => {
      const cardId = await wallet(type, 1000)
      expect((await spend(cardId, { applyWalletDelta: false })).status).toBe(201)
      expect(await amountOf(cardId)).toBe(1000)
      expect((await statement(cardId)).current_cycle_purchases).toBe(300)
    })

    it('says why when it goes over the limit, and saves nothing', async () => {
      const cardId = await wallet(type, 4800)
      expect(await spend(cardId)).toMatchObject({
        status: 400, body: { error: 'El gasto supera el crédito disponible' },
      })
      expect(await amountOf(cardId)).toBe(4800)
      expect(await prisma.expense.count({ where: owner })).toBe(0)
      expect((await spend(cardId, { amount: 200 })).status).toBe(201)
      expect(await amountOf(cardId)).toBe(5000)
    })

    it('planned, it does not touch the debt', async () => {
      const cardId = await wallet(type, 1000)
      expect((await spend(cardId, { isPaid: false })).status).toBe(201)
      expect(await amountOf(cardId)).toBe(1000)
    })
  })

  it('Ahorrar makes one transfer, moves both balances and creates no income or expense', async () => {
    const debit = await wallet('DEBIT_CARD', 1000)
    const goal = await wallet('GOAL', 50)
    const { status } = await call(postTransfer, '/api/wallets/transfers', 'POST', {
      from_wallet_id: debit, to_wallet_id: goal, amount: 250.5, fee_amount: 0,
      note: null, transferred_at: '2026-03-20', exclude_from_report: true,
    })
    expect(status).toBe(201)
    expect([await amountOf(debit), await amountOf(goal)]).toEqual([749.5, 300.5])
    expect(await prisma.walletTransfer.count({ where: owner })).toBe(1)
    expect(await prisma.income.count({ where: owner })).toBe(0)
    expect(await prisma.expense.count({ where: owner })).toBe(0)
  })

  describe('wallet edits with a balance below zero', () => {
    const patch = (id: number, body: unknown) => call(patchWallet, `/api/wallets?id=${id}`, 'PATCH', body)

    it.each(['CREDIT_CARD', 'DEPARTMENT_STORE_CARD', 'GOAL'] as const)(
      '%s can be renamed, even when the same amount is sent again',
      async (type) => {
        const id = await wallet(type, -150)
        expect((await patch(id, { name: 'Otra' })).status).toBe(200)
        expect((await patch(id, { name: 'Otra más', amount: -150 })).status).toBe(200)
        expect(await amountOf(id)).toBe(-150)
        expect(await patch(id, { amount: -151 })).toMatchObject({
          status: 400, body: { error: expect.stringMatching(/saldo negativo/) },
        })
        expect((await patch(id, { amount: 20 })).status).toBe(200)
        expect(await amountOf(id)).toBe(20)
      },
    )

    it('cash takes a new negative balance but cannot become a goal with it', async () => {
      const id = await wallet('CASH', 100)
      expect((await patch(id, { amount: -80 })).status).toBe(200)
      expect(await amountOf(id)).toBe(-80)
      const toGoal = await patch(id, { type: 'GOAL', goal_amount: 500, goal_due_date: '2027-12-01' })
      expect(toGoal).toMatchObject({ status: 400, body: { error: expect.stringMatching(/saldo negativo/) } })
    })
  })
})
