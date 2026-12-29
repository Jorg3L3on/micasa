import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { NextRequest } from 'next/server'
import { DELETE as undoRoute, GET as getRoute, PATCH as patchRoute } from '@/app/api/transfers/[id]/route'
import { POST as postTransfer } from '@/app/api/transfers/route'
import { addCalendarDays, formatCalendarDate, todayCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import prisma from '@/lib/prisma'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'

/** Making a member-to-house transfer the way the form of the app does: with a date and a submission. */
describe.skipIf(!DB_URL)('a member-to-house transfer made from the app (DB)', () => {
  const TODAY = todayCalendarDate()
  let ana: number
  let beto: number
  let houseId: number
  let otherHouseId: number
  let personal: number
  let betoWallet: number
  let houseBank: number
  let goal: number

  const answer = async (response: Response) => ({ status: response.status, body: await response.json() })
  const request = (path: string, method: string, body?: unknown, owner = `ownerType=user&ownerId=${ana}`) =>
    new NextRequest(`http://localhost${path}${path.includes('?') ? '&' : '?'}${owner}`, {
      method, ...(body ? { body: JSON.stringify(body) } : {}),
    })
  const create = async (changes: Record<string, unknown> = {}, owner?: string) =>
    answer(
      await postTransfer(
        request('/api/transfers', 'POST', {
          amount: 300, user_id: ana, house_id: houseId, user_wallet_id: personal, house_wallet_id: houseBank,
          date: TODAY, note: 'Renta', submission_id: randomUUID(), ...changes,
        }, owner),
      ),
    )
  const balances = async () => {
    const rows = await prisma.wallet.findMany({ where: { id: { in: [personal, houseBank, betoWallet] } } })
    const of = (id: number) => Number(rows.find((row) => row.id === id)?.amount)
    return [of(personal), of(houseBank), of(betoWallet)]
  }
  const saved = async () => ({
    transfers: await prisma.transfer.count({ where: { user_id: ana } }),
    expenses: await prisma.expense.count({ where: { user_id: ana } }),
    incomes: await prisma.income.count({ where: { house_id: { in: [houseId, otherHouseId] } } }),
  })
  const ONCE = { transfers: 1, expenses: 1, incomes: 1 }
  const NOTHING = { transfers: 0, expenses: 0, incomes: 0 }
  const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })

  beforeEach(async () => {
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const user = async (name: string) =>
        (await prisma.user.create({ data: { name, email: `${randomUUID()}@example.test`, password: 'x' } })).id
      ana = await user('Ana')
      beto = await user('Beto')
      const house = async (name: string, members: number[]) =>
        (
          await prisma.house.create({
            data: { name, owner_id: beto, members: { create: members.map((id) => ({ user_id: id, role: 'MEMBER' as const })) } },
          })
        ).id
      houseId = await house('Casa', [ana, beto])
      otherHouseId = await house('Ajena', [beto])
      const wallet = async (owner: { user_id: number | null; house_id: number | null }, amount: number, type: 'DEBIT_CARD' | 'GOAL') =>
        (await prisma.wallet.create({ data: { ...owner, name: 'Billetera', type, amount, ...(type === 'GOAL' ? { goal_amount: 5000, goal_due_date: new Date('2027-12-01') } : {}) } })).id
      personal = await wallet({ user_id: ana, house_id: null }, 1000, 'DEBIT_CARD')
      goal = await wallet({ user_id: ana, house_id: null }, 1000, 'GOAL')
      betoWallet = await wallet({ user_id: beto, house_id: null }, 70, 'DEBIT_CARD')
      houseBank = await wallet({ user_id: null, house_id: houseId }, 500, 'DEBIT_CARD')
    })
    auth.mockResolvedValue({ user: { id: String(ana), name: 'Ana', email: 'a@example.test' }, sid: randomUUID() })
  })
  afterAll(closeTestPool)

  it.each(['user', 'house'] as const)('saves both sides once and moves both balances, from the %s side', async (side) => {
    const { status, body } = await create({}, `ownerType=${side}&ownerId=${side === 'user' ? ana : houseId}`)
    expect(status, JSON.stringify(body)).toBe(201)
    expect(await saved()).toEqual(ONCE)
    expect(await balances()).toEqual([700, 800, 70])
    const expense = await prisma.expense.findUniqueOrThrow({ where: { id: body.user_expense_id } })
    const income = await prisma.income.findUniqueOrThrow({ where: { id: body.house_income_id } })
    expect(expense).toMatchObject({ description: 'Renta', user_id: ana, house_id: null, is_paid: true, wallet_id: personal })
    expect(income).toMatchObject({ source: 'Renta', user_id: null, house_id: houseId, wallet_id: houseBank, wallet_credited: true })
  })

  it('creates the quincena of the date on both sides when there is none', async () => {
    const date = addCalendarDays(TODAY, -40)
    expect(await prisma.fortnight.count({ where: { OR: [{ user_id: ana }, { house_id: houseId }] } })).toBe(0)
    const { body } = await create({ date })
    const ref = getCalendarFortnightRefForYmd(date)
    const expense = await prisma.expense.findUniqueOrThrow({ where: { id: body.user_expense_id }, include: { fortnight: true } })
    const income = await prisma.income.findUniqueOrThrow({ where: { id: body.house_income_id }, include: { fortnight: true } })
    expect(expense.fortnight).toMatchObject({ ...ref, user_id: ana, house_id: null })
    expect(income.fortnight).toMatchObject({ ...ref, user_id: null, house_id: houseId })
    expect([formatCalendarDate(expense.payment_date!), formatCalendarDate(income.received_at)]).toEqual([date, date])
  })

  it('a double tap makes one transfer, at once or later', async () => {
    const submission_id = randomUUID()
    const answers = await Promise.all([create({ submission_id }), create({ submission_id }), create({ submission_id })])
    answers.push(await create({ submission_id }))
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201, 201])
    expect(new Set(answers.map(({ body }) => body.id)).size).toBe(1)
    expect(await saved()).toEqual(ONCE)
    expect(await balances()).toEqual([700, 800, 70])
  })

  it('two forms with the same data are two transfers', async () => {
    await create()
    await create()
    expect(await saved()).toEqual({ transfers: 2, expenses: 2, incomes: 2 })
    expect(await balances()).toEqual([400, 1100, 70])
  })

  it('the same form with other data changes nothing and says it was saved', async () => {
    const submission_id = randomUUID()
    await create({ submission_id })
    const again = await create({ submission_id, amount: 900 })
    expect(again.status).toBe(409)
    expect(again.body.error).toMatch(/ya se guardó con otros datos/)
    expect(await balances()).toEqual([700, 800, 70])
  })

  it('may leave the personal wallet below zero', async () => {
    expect((await create({ amount: 1500 })).status).toBe(201)
    expect(await balances()).toEqual([-500, 2000, 70])
  })

  it('stays pending when the house has no wallet to receive it', async () => {
    const { body } = await create({ house_wallet_id: null })
    const { body: detail } = await answer(await getRoute(request(`/api/transfers/${body.id}`, 'GET'), params(body.id)))
    expect(detail).toMatchObject({ canReceive: true, canChange: true, house: null })
    expect(await balances()).toEqual([700, 500, 70])
  })

  it('can be corrected and undone right away, and a late repeat does not bring it back', async () => {
    const submission_id = randomUUID()
    const { body } = await create({ submission_id })
    const version = async () =>
      (await answer(await getRoute(request(`/api/transfers/${body.id}`, 'GET'), params(body.id)))).body.version as string
    const corrected = await patchRoute(
      request(`/api/transfers/${body.id}`, 'PATCH', { version: await version(), amount: 100 }), params(body.id),
    )
    expect(corrected.status).toBe(200)
    expect(await balances()).toEqual([900, 600, 70])
    const undone = await undoRoute(
      request(`/api/transfers/${body.id}?version=${encodeURIComponent(await version())}`, 'DELETE'), params(body.id),
    )
    expect(undone.status).toBe(200)
    const late = await create({ submission_id })
    expect(late.status).toBe(409)
    expect(late.body.error).toMatch(/después se deshizo/)
    expect(await saved()).toEqual(NOTHING)
    expect(await balances()).toEqual([1000, 500, 70])
  })

  it.each([
    ['the wallet of another person', () => ({ user_wallet_id: betoWallet }), 400, /Billetera personal inválida/],
    ['a house wallet as the personal one', () => ({ user_wallet_id: houseBank }), 400, /Billetera personal inválida/],
    ['a personal wallet as the house one', () => ({ house_wallet_id: personal }), 400, /Billetera de la casa inválida/],
    ['a savings goal', () => ({ user_wallet_id: goal }), 400, /efectivo o débito/],
    ['a house the person is not in', () => ({ house_id: otherHouseId, house_wallet_id: null }), 403, /No eres miembro/],
    ['the account of another person', () => ({ user_id: beto, user_wallet_id: betoWallet }), 403, /tu cuenta personal/],
    ['no date and no quincenas', () => ({ date: undefined }), 400, /datos de la transferencia/],
    ['an amount of zero', () => ({ amount: 0 }), 400, /datos de la transferencia/],
  ])('refuses %s and saves nothing', async (_, changes, status, message) => {
    const result = await create(changes())
    expect(result.status).toBe(status)
    expect(result.body.error).toMatch(message)
    expect(await saved()).toEqual(NOTHING)
    expect(await balances()).toEqual([1000, 500, 70])
  })
})
