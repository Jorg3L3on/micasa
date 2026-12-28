import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { NextRequest } from 'next/server'
import { DELETE as deleteIncome, PUT as putIncome } from '@/app/api/incomes/route'
import { PATCH as patchIncome } from '@/app/api/incomes/[id]/route'
import { POST as postWalletIncome } from '@/app/api/wallets/[id]/incomes/route'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { updateIncomeForOwner } from '@/lib/finance/income.service'
import prisma from '@/lib/prisma'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'

/** An income added from a wallet, through its routes: its money is in the balance exactly once. */
describe.skipIf(!DB_URL)('quick wallet income (DB)', () => {
  let userId: number
  let owner: { user_id: number; house_id: null }
  let categoryId: number
  let bbva: number
  let cash: number
  let goal: number

  const asSystem = <T>(fn: () => Promise<T>) =>
    runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, fn)
  const balances = async () => {
    const rows = await prisma.wallet.findMany({ where: { id: { in: [bbva, cash, goal] } } })
    const of = (id: number) => Number(rows.find((row) => row.id === id)?.amount)
    return { bbva: of(bbva), cash: of(cash), goal: of(goal) }
  }
  const request = (path: string, method: string, body?: unknown) =>
    new NextRequest(
      `http://localhost${path}${path.includes('?') ? '&' : '?'}ownerType=user&ownerId=${userId}`,
      { method, ...(body ? { body: JSON.stringify(body) } : {}), headers: { 'Content-Type': 'application/json' } },
    )
  const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })

  const add = async (walletId: number, amount = 100) => {
    const response = await postWalletIncome(
      request(`/api/wallets/${walletId}/incomes`, 'POST', {
        date: '2026-12-05', amount, source: 'Venta', category_id: categoryId,
      }),
      params(walletId),
    )
    expect(response.status).toBe(201)
    return (await response.json()).id as number
  }
  const edit = async (id: number, body: Record<string, unknown>) =>
    expect((await patchIncome(request(`/api/incomes/${id}`, 'PATCH', body), params(id))).status).toBe(200)
  const receive = async (id: number, body: Record<string, unknown>) =>
    expect((await putIncome(request(`/api/incomes?id=${id}`, 'PUT', body))).status).toBe(200)
  const remove = async (id: number) =>
    expect((await deleteIncome(request(`/api/incomes?id=${id}`, 'DELETE'))).status).toBe(200)

  beforeEach(async () => {
    await asSystem(async () => {
      const email = `wallet-income-${randomUUID()}@example.test`
      userId = (await prisma.user.create({ data: { name: 'Ana', email, password: 'x' } })).id
      owner = { user_id: userId, house_id: null }
      categoryId = (await prisma.category.create({ data: { ...owner, name: 'Ventas', kind: 'INCOME' } })).id
      const wallet = async (data: Omit<Parameters<typeof prisma.wallet.create>[0]['data'], 'user_id' | 'house_id'>) =>
        (await prisma.wallet.create({ data: { ...data, ...owner } as never })).id
      bbva = await wallet({ name: 'BBVA', type: 'DEBIT_CARD', amount: 1000 })
      cash = await wallet({ name: 'Efectivo', type: 'CASH', amount: 200 })
      goal = await wallet({
        name: 'Viaje', type: 'GOAL', amount: 0, goal_amount: 5000,
        goal_due_date: parseCalendarDate('2027-12-01'),
      })
      auth.mockResolvedValue({ user: { id: String(userId), name: 'Ana', email }, sid: randomUUID() })
    })
  })
  afterAll(closeTestPool)

  it('adds the money once and marks the income as credited', async () => {
    const id = await add(bbva)
    expect(await balances()).toEqual({ bbva: 1100, cash: 200, goal: 0 })
    expect(await prisma.income.findUniqueOrThrow({ where: { id } })).toMatchObject({
      wallet_id: bbva, wallet_credited: true,
    })
  })

  it('a new amount moves only the difference', async () => {
    const id = await add(bbva)
    await edit(id, { amount: 160.5 })
    expect(await balances()).toEqual({ bbva: 1160.5, cash: 200, goal: 0 })
  })

  it('a new wallet takes the money along', async () => {
    const id = await add(bbva)
    await edit(id, { wallet_id: cash })
    expect(await balances()).toEqual({ bbva: 1000, cash: 300, goal: 0 })
  })

  it.each([
    ['the same amount', { amount: 100 }, { bbva: 1100, cash: 200, goal: 0 }],
    ['another amount', { amount: 130 }, { bbva: 1130, cash: 200, goal: 0 }],
    ['the planned flag', { amount: 130, planned: true }, { bbva: 1130, cash: 200, goal: 0 }],
  ])('receiving it with %s does not credit it a second time', async (_, body, expected) => {
    const id = await add(bbva)
    await receive(id, body)
    expect(await balances()).toEqual(expected)
  })

  it('receiving it in another wallet moves the money there', async () => {
    const id = await add(bbva)
    await receive(id, { amount: 100, wallet_id: cash })
    expect(await balances()).toEqual({ bbva: 1000, cash: 300, goal: 0 })
  })

  it('updateIncomeForOwner (Claude) does not credit it a second time', async () => {
    const id = await add(bbva)
    const update = (amount: number, walletId?: number) =>
      runWithAuditActor({ source: 'WEB', userId, actorName: 'Ana' }, () =>
        updateIncomeForOwner({ id, ownerFilter: owner, amount, walletId }),
      )
    await update(130)
    expect(await balances()).toEqual({ bbva: 1130, cash: 200, goal: 0 })
    await update(130, cash)
    expect(await balances()).toEqual({ bbva: 1000, cash: 330, goal: 0 })
  })

  it('deleting it gives the money back, also from a goal and after an edit', async () => {
    await remove(await add(bbva))
    expect(await balances()).toEqual({ bbva: 1000, cash: 200, goal: 0 })

    const saved = await add(goal, 300)
    expect(await balances()).toEqual({ bbva: 1000, cash: 200, goal: 300 })
    await remove(saved)
    expect(await balances()).toEqual({ bbva: 1000, cash: 200, goal: 0 })

    const moved = await add(bbva)
    await edit(moved, { amount: 250, wallet_id: cash })
    await remove(moved)
    expect(await balances()).toEqual({ bbva: 1000, cash: 200, goal: 0 })
  })
})
