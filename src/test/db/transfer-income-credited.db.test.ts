import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { NextRequest } from 'next/server'
import { DELETE as deleteIncome, PUT as putIncome } from '@/app/api/incomes/route'
import { PATCH as patchIncome } from '@/app/api/incomes/[id]/route'
import { POST as postTransfer } from '@/app/api/transfers/route'
import { todayCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { resolveOrCreateFortnight } from '@/lib/fortnights'
import { deleteExpense } from '@/lib/finance/expense.service'
import { getIncomeDetailForOwner, updateIncomeForOwner } from '@/lib/finance/income.service'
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

  it('receiving it in another wallet moves the money there', async () => {
    const { incomeId } = await transfer()
    await receive(incomeId, { amount: 300, wallet_id: houseCash })
    expect(await balances()).toEqual({ personal: 700, houseBank: 500, houseCash: 350 })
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
})
