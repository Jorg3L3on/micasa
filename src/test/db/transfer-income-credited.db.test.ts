import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { NextRequest } from 'next/server'
import { DELETE as deleteIncome, PUT as putIncome } from '@/app/api/incomes/route'
import { PATCH as patchIncome } from '@/app/api/incomes/[id]/route'
import { PUT as putTransaction } from '@/app/api/transactions/route'
import { POST as postTransfer } from '@/app/api/transfers/route'
import { todayCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { resolveOrCreateFortnight } from '@/lib/fortnights'
import { deleteExpense, toggleExpensePaid, updateExpense } from '@/lib/finance/expense.service'
import {
  getIncomeDetailForOwner,
  INCOME_TRANSFER_LOCKED_MESSAGE,
  updateIncomeForOwner,
} from '@/lib/finance/income.service'
import {
  loadSimulationBaseline,
  loadSimulationWallets,
} from '@/lib/finance/purchase-simulation/purchase-simulation.service'
import { loadTransactionsFirstPage } from '@/lib/finance/transactions-page.service'
import prisma from '@/lib/prisma'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'
import { transactionsPageQuerySchema } from '@/schemas/transactions-page.schema'

/** A member-to-house transfer, through its route: the house has the money exactly once. */
describe.skipIf(!DB_URL)('income of a member-to-house transfer (DB)', () => {
  const TODAY = todayCalendarDate()

  let userId: number
  let houseId: number
  let owner: { user_id: number; house_id: null }
  let houseOwner: { user_id: null; house_id: number }
  let categoryId: number
  let personal: number
  let houseBank: number
  let houseCash: number

  const as = <T>(fn: () => Promise<T>) => runWithAuditActor({ source: 'WEB', userId, actorName: 'Ana' }, fn)
  const balances = async () => {
    const rows = await prisma.wallet.findMany({ where: { id: { in: [personal, houseBank, houseCash] } } })
    const of = (id: number) => Number(rows.find((row) => row.id === id)?.amount)
    return { personal: of(personal), houseBank: of(houseBank), houseCash: of(houseCash) }
  }
  const TRANSFERRED = { personal: 700, houseBank: 800, houseCash: 50 }

  const request = (path: string, method: string, body?: unknown) =>
    new NextRequest(
      `http://localhost${path}${path.includes('?') ? '&' : '?'}ownerType=house&ownerId=${houseId}`,
      { method, ...(body ? { body: JSON.stringify(body) } : {}), headers: { 'Content-Type': 'application/json' } },
    )
  const fortnight = async (who: { ownerType: 'user' | 'house'; ownerId: number }) =>
    (await as(() => resolveOrCreateFortnight({ ...who, ...getCalendarFortnightRefForYmd(TODAY) }))).id

  /** Ana gives the house 300 today. */
  const transfer = async (houseWalletId: number | null = houseBank) => {
    const response = await postTransfer(
      request('/api/transfers', 'POST', {
        amount: 300, user_id: userId, house_id: houseId,
        user_wallet_id: personal, house_wallet_id: houseWalletId,
        user_fortnight_id: await fortnight({ ownerType: 'user', ownerId: userId }),
        house_fortnight_id: await fortnight({ ownerType: 'house', ownerId: houseId }),
      }),
    )
    const body = await response.json()
    expect(response.status, JSON.stringify(body)).toBe(201)
    return { incomeId: body.house_income_id as number, expenseId: body.user_expense_id as number }
  }
  const receive = async (id: number, body: Record<string, unknown>) =>
    expect(
      (await putIncome(request(`/api/incomes?id=${id}`, 'PUT', { category_id: categoryId, ...body }))).status,
    ).toBe(200)
  const simulatedIncomes = async () => {
    const wallets = await loadSimulationWallets(houseOwner)
    const baseline = await loadSimulationBaseline(houseOwner, wallets, TODAY)
    return {
      opening: baseline.opening_balance,
      toCome: baseline.flows.filter((flow) => flow.kind === 'income').map((flow) => flow.amount),
    }
  }

  beforeEach(async () => {
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const email = `transfer-income-${randomUUID()}@example.test`
      userId = (await prisma.user.create({ data: { name: 'Ana', email, password: 'x' } })).id
      houseId = (
        await prisma.house.create({
          data: { name: 'Casa', owner_id: userId, members: { create: { user_id: userId, role: 'OWNER' } } },
        })
      ).id
      owner = { user_id: userId, house_id: null }
      houseOwner = { user_id: null, house_id: houseId }
      categoryId = (await prisma.category.create({ data: { ...houseOwner, name: 'Aportes', kind: 'INCOME' } })).id
      personal = (await prisma.wallet.create({ data: { ...owner, name: 'BBVA', type: 'DEBIT_CARD', amount: 1000 } })).id
      houseBank = (await prisma.wallet.create({ data: { ...houseOwner, name: 'Banco', type: 'DEBIT_CARD', amount: 500 } })).id
      houseCash = (await prisma.wallet.create({ data: { ...houseOwner, name: 'Caja', type: 'CASH', amount: 50 } })).id
      auth.mockResolvedValue({ user: { id: String(userId), name: 'Ana', email }, sid: randomUUID() })
    })
  })
  afterAll(closeTestPool)

  it('moves the money once and marks the income as credited', async () => {
    const { incomeId } = await transfer()
    expect(await balances()).toEqual(TRANSFERRED)
    expect(await prisma.income.findUniqueOrThrow({ where: { id: incomeId } })).toMatchObject({
      wallet_id: houseBank, wallet_credited: true,
    })
    expect(await getIncomeDetailForOwner(incomeId, houseOwner)).toMatchObject({ credited: true })
  })

  it.each([
    ['as is', {}],
    ['with the planned flag', { planned: true }],
  ])('receiving it %s does not credit it a second time', async (_, body) => {
    const { incomeId } = await transfer()
    await receive(incomeId, { amount: 300, ...body })
    expect(await balances()).toEqual(TRANSFERRED)
  })

  it('updateIncomeForOwner (Claude) does not credit it a second time', async () => {
    const { incomeId } = await transfer()
    await as(() => updateIncomeForOwner({ id: incomeId, ownerFilter: houseOwner, amount: 300 }))
    expect(await balances()).toEqual(TRANSFERRED)
  })

  it('Simular has it in the opening balance and not as still to come', async () => {
    await transfer()
    expect(await simulatedIncomes()).toEqual({ opening: 850, toCome: [] })
  })

  it('Operaciones shows it on the day it is made', async () => {
    const { incomeId } = await transfer()
    const page = await loadTransactionsFirstPage(
      houseOwner,
      transactionsPageQuerySchema.parse({ type: 'income' }),
    )
    expect(page.rows).toMatchObject([{ id: incomeId, amount: 300, paymentMethod: 'Banco' }])
  })

  // The app has no way to undo a transfer: neither half may go alone and leave the wallets apart.
  it('neither half can be edited or deleted on its own, and both wallets stay right', async () => {
    const { incomeId, expenseId } = await transfer()
    const edited = await patchIncome(request(`/api/incomes/${incomeId}`, 'PATCH', { amount: 1 }), {
      params: Promise.resolve({ id: String(incomeId) }),
    })
    const deleted = await deleteIncome(request(`/api/incomes?id=${incomeId}`, 'DELETE'))
    expect([edited.status, deleted.status]).toEqual([400, 400])
    await expect(as(() => deleteExpense({ id: expenseId, ownerFilter: owner }))).rejects.toMatchObject({
      code: 'EXPENSE_TRANSFER_LOCKED',
    })
    expect(await prisma.transfer.count({ where: { house_income_id: incomeId, user_expense_id: expenseId } })).toBe(1)
    expect(await balances()).toEqual(TRANSFERRED)
  })

  it('without a house wallet it is not marked, and receiving it credits it once', async () => {
    const { incomeId } = await transfer(null)
    expect(await balances()).toEqual({ personal: 700, houseBank: 500, houseCash: 50 })
    expect(await prisma.income.findUniqueOrThrow({ where: { id: incomeId } })).toMatchObject({
      wallet_id: null, wallet_credited: false,
    })
    expect(await simulatedIncomes()).toEqual({ opening: 550, toCome: [300] })

    await receive(incomeId, { amount: 300, wallet_id: houseBank })
    await receive(incomeId, { amount: 300 })
    expect(await balances()).toEqual(TRANSFERRED)
  })

  describe('neither half can change without the other', () => {
    const LOCKED = { status: 400, error: INCOME_TRANSFER_LOCKED_MESSAGE }
    const put = async (id: number, body: Record<string, unknown>) => {
      const response = await putIncome(request(`/api/incomes?id=${id}`, 'PUT', body))
      return { status: response.status, error: (await response.json()).error }
    }
    const claude = (id: number, change: { amount: number; walletId?: number; forceWalletCredit?: boolean }) =>
      as(() => updateIncomeForOwner({ id, ownerFilter: houseOwner, ...change }))
    const locked = { code: 'INCOME_LOCKED', message: INCOME_TRANSFER_LOCKED_MESSAGE }
    const incomeRow = (id: number) => prisma.income.findUniqueOrThrow({ where: { id } })
    const expenseRow = (id: number) => prisma.expense.findUniqueOrThrow({ where: { id } })

    it.each([
      ['another amount', () => ({ amount: 200 })],
      ['another amount as planned', () => ({ amount: 200, planned: true })],
      ['another wallet', () => ({ amount: 300, wallet_id: houseCash })],
      ['a second credit', () => ({ amount: 300, force_wallet_credit: true })],
    ])('PUT refuses %s once received', async (_, change) => {
      const { incomeId } = await transfer()
      const before = await incomeRow(incomeId)
      expect(await put(incomeId, { category_id: categoryId, ...change() })).toEqual(LOCKED)
      expect(await incomeRow(incomeId)).toEqual(before)
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('PUT fills in a missing category and then keeps it', async () => {
      const { incomeId } = await transfer()
      const other = await as(() =>
        prisma.category.create({ data: { ...houseOwner, name: 'Otros', kind: 'INCOME' } }),
      )
      await receive(incomeId, { amount: 300 })
      expect(await incomeRow(incomeId)).toMatchObject({ category_id: categoryId })
      expect(await put(incomeId, { amount: 300, category_id: other.id })).toEqual(LOCKED)
      expect(await incomeRow(incomeId)).toMatchObject({ category_id: categoryId })
    })

    it.each([
      ['another amount', () => ({ amount: 200 })],
      ['another wallet', () => ({ amount: 300, walletId: houseCash })],
      ['a second credit', () => ({ amount: 300, forceWalletCredit: true })],
    ])('Claude cannot make %s once received', async (_, change) => {
      const { incomeId } = await transfer()
      const before = await incomeRow(incomeId)
      await expect(claude(incomeId, change())).rejects.toMatchObject(locked)
      expect(await incomeRow(incomeId)).toEqual(before)
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('without a house wallet, both paths refuse another amount and leave it to be received', async () => {
      const { incomeId } = await transfer(null)
      const before = await incomeRow(incomeId)
      for (const planned of [false, true]) {
        expect(
          await put(incomeId, { amount: 200, wallet_id: houseBank, category_id: categoryId, planned }),
        ).toEqual(LOCKED)
      }
      await expect(claude(incomeId, { amount: 200, walletId: houseBank })).rejects.toMatchObject(locked)
      expect(await incomeRow(incomeId)).toEqual(before)
      expect(await balances()).toEqual({ personal: 700, houseBank: 500, houseCash: 50 })
    })

    it('without a house wallet, Claude receives it once', async () => {
      const { incomeId } = await transfer(null)
      await claude(incomeId, { amount: 300, walletId: houseBank })
      await claude(incomeId, { amount: 300, walletId: houseBank })
      expect(await balances()).toEqual(TRANSFERRED)
    })

    // Saved before MIC-31: the house wallet already has the money but the mark says it does not.
    it.each([
      ['PUT', (id: number) => receive(id, { amount: 300 })],
      ['Claude', (id: number) => claude(id, { amount: 300 })],
    ])('%s does not credit again a transfer that was saved with the wrong mark', async (_, update) => {
      const { incomeId } = await transfer()
      await as(() => prisma.income.update({ where: { id: incomeId }, data: { wallet_credited: false } }))
      await update(incomeId)
      expect(await balances()).toEqual(TRANSFERRED)
      expect(await incomeRow(incomeId)).toMatchObject({ wallet_credited: true })
    })

    it('an income that is not from a transfer still changes amount and wallet', async () => {
      const house_fortnight = await fortnight({ ownerType: 'house', ownerId: houseId })
      const { id } = await as(() =>
        prisma.income.create({
          data: {
            ...houseOwner, fortnight_id: house_fortnight, amount: 100, source: 'Venta',
            received_at: new Date(), wallet_id: houseBank, wallet_credited: true, category_id: categoryId,
          },
        }),
      )
      expect((await put(id, { amount: 150, wallet_id: houseCash })).status).toBe(200)
      expect(await balances()).toEqual({ personal: 1000, houseBank: 400, houseCash: 200 })
      await claude(id, { amount: 100, walletId: houseBank })
      expect(await balances()).toEqual({ personal: 1000, houseBank: 500, houseCash: 50 })
    })

    it('the personal expense refuses every change, through the app and through Claude', async () => {
      const { expenseId } = await transfer()
      const before = await expenseRow(expenseId)
      const changes = [
        [{ amount: 200 }, { amount: 200 }],
        [{ payment_date: '2026-01-05' }, { paymentDate: '2026-01-05' }],
        [{ is_paid: false }, { isPaid: false }],
        [{ description: 'Otra cosa' }, { description: 'Otra cosa' }],
      ] as const
      for (const [body, change] of changes) {
        const response = await putTransaction(
          new NextRequest(
            `http://localhost/api/transactions?id=${expenseId}&ownerType=user&ownerId=${userId}`,
            { method: 'PUT', body: JSON.stringify(body) },
          ),
        )
        expect(response.status).toBe(400)
        expect((await response.json()).error).toMatch(/transferencias/)
        await expect(
          as(() => updateExpense({ id: expenseId, ownerFilter: owner, ...change })),
        ).rejects.toMatchObject({ code: 'EXPENSE_TRANSFER_LOCKED' })
      }
      await expect(
        as(() => toggleExpensePaid({ id: expenseId, paid: false, ownerFilter: owner })),
      ).rejects.toMatchObject({ code: 'EXPENSE_TRANSFER_LOCKED' })
      expect(await expenseRow(expenseId)).toEqual(before)
      expect(await balances()).toEqual(TRANSFERRED)
    })
  })
})
