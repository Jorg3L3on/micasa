import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { NextRequest } from 'next/server'
import { PUT as putIncome } from '@/app/api/incomes/route'
import { DELETE as undoRoute, GET as getRoute, PATCH as patchRoute } from '@/app/api/transfers/[id]/route'
import { POST as receiveRoute } from '@/app/api/transfers/[id]/receive/route'
import { POST as postTransfer } from '@/app/api/transfers/route'
import { addCalendarDays, formatCalendarDate, todayCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { resolveOrCreateFortnight } from '@/lib/fortnights'
import { TRANSFER_EXPENSE_LOCKED_MESSAGE } from '@/lib/finance/expense.service'
import { updateIncomeForOwner } from '@/lib/finance/income.service'
import { loadTransactionsFirstPage } from '@/lib/finance/transactions-page.service'
import { connectInMemoryMcp } from '@/lib/mcp/testing/in-memory-client'
import { registerExpenseTools } from '@/lib/mcp/tools/expenses'
import { registerHouseTools } from '@/lib/mcp/tools/houses'
import { registerTransferTools } from '@/lib/mcp/tools/transfers'
import prisma from '@/lib/prisma'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'
import { transactionsPageQuerySchema } from '@/schemas/transactions-page.schema'

/** Correcting, undoing and receiving a member-to-house transfer, through the routes the app calls. */
describe.skipIf(!DB_URL)('changes to a member-to-house transfer (DB)', () => {
  const TODAY = todayCalendarDate()

  let ana: number
  let beto: number
  let houseId: number
  let categoryId: number
  let personal: number
  let houseBank: number
  let houseCash: number

  const as = <T>(fn: () => Promise<T>) => runWithAuditActor({ source: 'WEB', userId: ana, actorName: 'Ana' }, fn)
  const signIn = (id: number) =>
    auth.mockResolvedValue({ user: { id: String(id), name: 'x', email: 'x@example.test' }, sid: randomUUID() })
  const balances = async () => {
    const rows = await prisma.wallet.findMany({ where: { id: { in: [personal, houseBank, houseCash] } } })
    const of = (id: number) => Number(rows.find((row) => row.id === id)?.amount)
    return { personal: of(personal), houseBank: of(houseBank), houseCash: of(houseCash) }
  }
  const START = { personal: 1000, houseBank: 500, houseCash: 50 }
  const TRANSFERRED = { personal: 700, houseBank: 800, houseCash: 50 }

  type Side = 'user' | 'house'
  const request = (path: string, method: string, body?: unknown, side: Side = 'house', ownerId?: number) =>
    new NextRequest(
      `http://localhost${path}${path.includes('?') ? '&' : '?'}ownerType=${side}&ownerId=${ownerId ?? (side === 'house' ? houseId : ana)}`,
      { method, ...(body ? { body: JSON.stringify(body) } : {}) },
    )
  const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
  const answer = async (response: Response) => ({ status: response.status, body: await response.json() })

  const detail = async (id: number, side: Side = 'house', ownerId?: number) =>
    answer(await getRoute(request(`/api/transfers/${id}`, 'GET', undefined, side, ownerId), params(id)))
  const version = async (id: number, side: Side = 'house') => (await detail(id, side)).body.version as string
  const correct = async (id: number, body: Record<string, unknown>, side: Side = 'house', ownerId?: number) =>
    answer(await patchRoute(request(`/api/transfers/${id}`, 'PATCH', body, side, ownerId), params(id)))
  const undo = async (id: number, v: string, side: Side = 'house', ownerId?: number) =>
    answer(
      await undoRoute(
        request(`/api/transfers/${id}?version=${encodeURIComponent(v)}`, 'DELETE', undefined, side, ownerId),
        params(id),
      ),
    )
  const receive = async (id: number, walletId: number, side: Side = 'house', ownerId?: number) =>
    answer(
      await receiveRoute(
        request(`/api/transfers/${id}/receive`, 'POST', { wallet_id: walletId }, side, ownerId),
        params(id),
      ),
    )

  const fortnight = async (ownerType: Side, ymd = TODAY) =>
    (
      await as(() =>
        resolveOrCreateFortnight({
          ownerType, ownerId: ownerType === 'user' ? ana : houseId, ...getCalendarFortnightRefForYmd(ymd),
        }),
      )
    ).id

  /** Ana gives the house 300 today. */
  const transfer = async (from: number | null = personal, to: number | null = houseBank) => {
    signIn(ana)
    const { status, body } = await answer(
      await postTransfer(
        request('/api/transfers', 'POST', {
          amount: 300, user_id: ana, house_id: houseId, user_wallet_id: from, house_wallet_id: to,
          user_fortnight_id: await fortnight('user'), house_fortnight_id: await fortnight('house'),
          note: 'Renta',
        }),
      ),
    )
    expect(status, JSON.stringify(body)).toBe(201)
    return { id: body.id as number, incomeId: body.house_income_id as number, expenseId: body.user_expense_id as number }
  }
  /** Rows saved before MIC-31: the house wallet has the money but the mark says it does not. */
  const forgetMark = (incomeId: number) =>
    as(() => prisma.income.update({ where: { id: incomeId }, data: { wallet_credited: false } }))
  const halves = async (t: { id: number; incomeId: number; expenseId: number }) => ({
    transfer: await prisma.transfer.findUnique({ where: { id: t.id } }),
    expense: await prisma.expense.findUnique({ where: { id: t.expenseId } }),
    income: await prisma.income.findUnique({ where: { id: t.incomeId } }),
  })
  const amounts = async (t: Parameters<typeof halves>[0]) => {
    const rows = await halves(t)
    return [rows.transfer, rows.expense, rows.income].map((row) => (row ? Number(row.amount) : null))
  }

  beforeEach(async () => {
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const user = async (name: string) =>
        (await prisma.user.create({ data: { name, email: `${randomUUID()}@example.test`, password: 'x' } })).id
      ana = await user('Ana')
      beto = await user('Beto')
      houseId = (
        await prisma.house.create({
          data: {
            name: 'Casa', owner_id: beto,
            members: { create: [{ user_id: ana, role: 'MEMBER' }, { user_id: beto, role: 'OWNER' }] },
          },
        })
      ).id
      const owner = { user_id: ana, house_id: null }
      const house = { user_id: null, house_id: houseId }
      categoryId = (await prisma.category.create({ data: { ...house, name: 'Aportes', kind: 'INCOME' } })).id
      personal = (await prisma.wallet.create({ data: { ...owner, name: 'BBVA', type: 'DEBIT_CARD', amount: 1000 } })).id
      houseBank = (await prisma.wallet.create({ data: { ...house, name: 'Banco', type: 'DEBIT_CARD', amount: 500 } })).id
      houseCash = (await prisma.wallet.create({ data: { ...house, name: 'Caja', type: 'CASH', amount: 50 } })).id
    })
    signIn(ana)
  })
  afterAll(closeTestPool)

  describe('correct', () => {
    it.each(['user', 'house'] as const)('changes both halves and both balances from the %s side', async (side) => {
      const t = await transfer()
      expect((await correct(t.id, { version: await version(t.id, side), amount: 120.5 }, side)).status).toBe(200)
      expect(await amounts(t)).toEqual([120.5, 120.5, 120.5])
      expect(await balances()).toEqual({ personal: 879.5, houseBank: 620.5, houseCash: 50 })
    })

    it('moves both halves to the quincena of the new date and renames them', async () => {
      const t = await transfer()
      const date = addCalendarDays(TODAY, -40)
      const result = await correct(t.id, { version: await version(t.id), date, note: 'Luz' })
      expect(result.status).toBe(200)
      const { transfer: row, expense, income } = await halves(t)
      expect(row).toMatchObject({ note: 'Luz' })
      expect(expense).toMatchObject({ description: 'Luz', fortnight_id: await fortnight('user', date), user_id: ana })
      expect(income).toMatchObject({ source: 'Luz', fortnight_id: await fortnight('house', date), house_id: houseId })
      expect([formatCalendarDate(expense!.payment_date!), formatCalendarDate(income!.received_at)]).toEqual([date, date])
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('an empty note goes back to the default names', async () => {
      const t = await transfer()
      await correct(t.id, { version: await version(t.id), note: '' })
      const { transfer: row, expense, income } = await halves(t)
      expect(row?.note).toBeNull()
      expect([expense?.description, income?.source]).toEqual(['Transferencia a casa', 'Transferencia desde usuario'])
    })

    it('moves only the wallets that had the money', async () => {
      const noHouse = await transfer(personal, null)
      await correct(noHouse.id, { version: await version(noHouse.id), amount: 100 })
      expect(await balances()).toEqual({ ...START, personal: 900 })
      expect((await halves(noHouse)).income).toMatchObject({ wallet_id: null, wallet_credited: false })

      const noPersonal = await transfer(null, houseBank)
      await correct(noPersonal.id, { version: await version(noPersonal.id), amount: 200 })
      expect(await balances()).toEqual({ personal: 900, houseBank: 700, houseCash: 50 })
    })

    it('an old transfer with the wrong mark still moves the house wallet, and the mark is fixed', async () => {
      const t = await transfer()
      await forgetMark(t.incomeId)
      await correct(t.id, { version: await version(t.id), amount: 100 })
      expect(await balances()).toEqual({ personal: 900, houseBank: 600, houseCash: 50 })
      expect((await halves(t)).income).toMatchObject({ wallet_credited: true })
    })

    it('two edits at once: one is saved and the other is refused', async () => {
      const t = await transfer()
      const v = await version(t.id)
      const results = await Promise.all([
        correct(t.id, { version: v, amount: 200 }),
        correct(t.id, { version: v, amount: 400 }),
      ])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      const [amount, ...others] = await amounts(t)
      expect(others).toEqual([amount, amount])
      expect(await balances()).toEqual({ personal: 1000 - amount!, houseBank: 500 + amount!, houseCash: 50 })
    })

    // Same as making it: Jorge accepts negative balances (MIC-39).
    it('may leave the personal wallet below zero', async () => {
      const t = await transfer()
      expect((await correct(t.id, { version: await version(t.id), amount: 1200 })).status).toBe(200)
      expect(await amounts(t)).toEqual([1200, 1200, 1200])
      expect(await balances()).toEqual({ personal: -200, houseBank: 1700, houseCash: 50 })
    })

    it.each([0, -5, 0.001])('refuses the amount %s', async (amount) => {
      const t = await transfer()
      expect((await correct(t.id, { version: await version(t.id), amount })).status).toBe(400)
      expect(await amounts(t)).toEqual([300, 300, 300])
    })
  })

  describe('change the wallets', () => {
    let savings: number
    const all = async () => ({
      ...(await balances()),
      savings: Number((await prisma.wallet.findUniqueOrThrow({ where: { id: savings } })).amount),
    })
    const wallet = (data: Record<string, unknown>) =>
      as(async () => (await prisma.wallet.create({ data: { type: 'CASH', amount: 0, name: 'Otra', ...data } as never })).id)
    beforeEach(async () => {
      savings = await wallet({ user_id: ana, name: 'Nómina', type: 'DEBIT_CARD', amount: 200 })
    })

    it('moves the source: the old wallet gets its money back and the new one pays, also below zero', async () => {
      const t = await transfer()
      expect((await correct(t.id, { version: await version(t.id), user_wallet_id: savings })).status).toBe(200)
      expect(await all()).toEqual({ personal: 1000, savings: -100, houseBank: 800, houseCash: 50 })
      expect((await halves(t)).expense).toMatchObject({ wallet_id: savings, is_paid: true, wallet_debited: true })
      expect((await undo(t.id, await version(t.id))).status).toBe(200)
      expect(await all()).toEqual({ ...START, savings: 200 })
    })

    it('moves the receiving wallet', async () => {
      const t = await transfer()
      expect((await correct(t.id, { version: await version(t.id), house_wallet_id: houseCash })).status).toBe(200)
      expect(await all()).toEqual({ personal: 700, savings: 200, houseBank: 500, houseCash: 350 })
      expect((await halves(t)).income).toMatchObject({ wallet_id: houseCash, wallet_credited: true })
      await undo(t.id, await version(t.id))
      expect(await all()).toEqual({ ...START, savings: 200 })
    })

    it('moves both with another amount at the same time', async () => {
      const t = await transfer()
      const body = { version: await version(t.id), amount: 120.55, user_wallet_id: savings, house_wallet_id: houseCash }
      expect((await correct(t.id, body)).status).toBe(200)
      expect(await amounts(t)).toEqual([120.55, 120.55, 120.55])
      expect(await all()).toEqual({ personal: 1000, savings: 79.45, houseBank: 500, houseCash: 170.55 })
      await undo(t.id, await version(t.id))
      expect(await all()).toEqual({ ...START, savings: 200 })
    })

    it('the same wallets again move nothing', async () => {
      const t = await transfer()
      const body = { version: await version(t.id), user_wallet_id: personal, house_wallet_id: houseBank }
      expect((await correct(t.id, body)).status).toBe(200)
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('one with no recorded wallets stays that way unless a wallet is chosen, and then moves once', async () => {
      const t = await transfer(null, null)
      await correct(t.id, { version: await version(t.id), amount: 100 })
      expect(await all()).toEqual({ ...START, savings: 200 })
      const body = { version: await version(t.id), user_wallet_id: savings, house_wallet_id: houseCash }
      expect((await correct(t.id, body)).status).toBe(200)
      expect((await correct(t.id, body)).status).toBe(409)
      expect(await all()).toEqual({ personal: 1000, savings: 100, houseBank: 500, houseCash: 150 })
      expect((await receive(t.id, houseBank)).status).toBe(409)
      await undo(t.id, await version(t.id))
      expect(await all()).toEqual({ ...START, savings: 200 })
    })

    it('an old one with the wrong mark takes the money out of the wallet that has it', async () => {
      const t = await transfer()
      await forgetMark(t.incomeId)
      await correct(t.id, { version: await version(t.id), house_wallet_id: houseCash })
      expect(await balances()).toEqual({ personal: 700, houseBank: 500, houseCash: 350 })
    })

    it('refuses wallets of someone else, of the other side, goals and cards, and changes nothing', async () => {
      const t = await transfer()
      const v = await version(t.id)
      const goal = { type: 'GOAL', goal_amount: 100, goal_due_date: new Date('2027-12-01') }
      const card = { type: 'CREDIT_CARD', credit_limit: 9000, cutoff_day: 5, due_day: 25 }
      for (const body of [
        { user_wallet_id: await wallet({ user_id: beto }) },
        { user_wallet_id: houseCash },
        { user_wallet_id: await wallet({ user_id: ana, ...goal }) },
        { user_wallet_id: await wallet({ user_id: ana, ...card }) },
        { house_wallet_id: savings },
        { house_wallet_id: await wallet({ house_id: houseId, ...goal }) },
        { house_wallet_id: await wallet({ house_id: houseId, ...card }) },
        // The good half of a request is not kept when the other half is refused.
        { user_wallet_id: savings, house_wallet_id: personal },
        { house_wallet_id: 2_000_000_000 },
      ]) {
        expect((await correct(t.id, { version: v, amount: 50, ...body })).status, JSON.stringify(body)).toBe(400)
      }
      expect(await amounts(t)).toEqual([300, 300, 300])
      expect(await all()).toEqual({ ...TRANSFERRED, savings: 200 })
    })

    it('an undo confirmed before the source changed is refused', async () => {
      const t = await transfer()
      const old = await version(t.id)
      await correct(t.id, { version: old, user_wallet_id: savings })
      expect((await undo(t.id, old)).status).toBe(409)
    })

    it('two changes at once: one is saved and no money is lost', async () => {
      const t = await transfer()
      const v = await version(t.id)
      const results = await Promise.all([
        correct(t.id, { version: v, user_wallet_id: savings }),
        correct(t.id, { version: v, house_wallet_id: houseCash }),
      ])
      expect(results.map((result) => result.status).sort()).toEqual([200, 409])
      const now = await all()
      expect([now.personal + now.savings, now.houseBank + now.houseCash]).toEqual([900, 850])
    })
  })

  describe('from Claude', () => {
    type Contexts = ('USER' | 'HOUSE')[]
    /** A real key of `userId`, through the real tool pipeline. */
    const claude = async (
      name: string,
      args: Record<string, unknown>,
      { userId = ana, scopes = ['read', 'write'], contexts = ['USER', 'HOUSE'] as Contexts, side = 'user' as Side } = {},
    ) => {
      const key = await as(() =>
        prisma.apiKey.create({
          data: {
            user_id: userId, name: 'Claude', key_hash: 'x', key_prefix: randomUUID(), scopes,
            allowedContexts: {
              create: contexts.map((owner_type) => ({ owner_type, owner_id: owner_type === 'USER' ? userId : houseId })),
            },
          },
        }),
      )
      const micasa_agent = { userId, scopes, authSource: 'api_key', apiKeyId: key.id, rateLimitIdentity: key.id }
      const client = await connectInMemoryMcp(
        (server) => {
          registerTransferTools(server)
          registerHouseTools(server)
          registerExpenseTools(server)
        },
        { authInfo: { token: 't', clientId: `api-key:${key.id}`, scopes, extra: { micasa_agent } } },
      )
      const result = await client.callTool(name, { owner_type: side, owner_id: side === 'user' ? userId : houseId, ...args })
      await client.close()
      return { isError: result.isError ?? false, body: JSON.parse(result.content[0]!.text), keyId: key.id }
    }

    it.each(['user', 'house'] as const)('corrects amount and wallets by name from the %s side, and undoes', async (side) => {
      const t = await transfer()
      const ref = side === 'user' ? { expense_id: t.expenseId } : { income_id: t.incomeId }
      const corrected = await claude('update_house_transfer', { ...ref, amount: 1100, house_wallet_name: 'caja' }, { side })
      expect(corrected).toMatchObject({
        isError: false,
        body: {
          transfer_id: t.id, amount: 1100, from_balance: -100, to_balance: 1150, house_wallet_name: 'Caja',
          warning: 'BBVA quedó con saldo negativo: -$100.00.',
        },
      })
      expect(await balances()).toEqual({ personal: -100, houseBank: 500, houseCash: 1150 })

      expect((await claude('undo_house_transfer', { transfer_id: t.id }, { side })).body.code).toBe('CONFIRM_REQUIRED')
      expect(await amounts(t)).toEqual([1100, 1100, 1100])
      const undone = await claude('undo_house_transfer', { transfer_id: t.id, confirm: true }, { side })
      expect(undone).toMatchObject({ isError: false, body: { undone: true, amount: 1100, to_balance: 50 } })
      expect(await amounts(t)).toEqual([null, null, null])
      expect(await balances()).toEqual(START)
      const rows = await prisma.auditLog.findMany({
        where: { entity_type: 'Transfer', entity_id: String(t.id), action: 'DELETE' },
      })
      expect(rows).toMatchObject([{ actor_user_id: ana, source: 'AGENT', api_key_id: undone.keyId }])
    })

    it('needs the write scope, both contexts and to be who sent it', async () => {
      const t = await transfer()
      for (const [name, args] of [
        ['update_house_transfer', { transfer_id: t.id, amount: 1 }],
        ['undo_house_transfer', { transfer_id: t.id, confirm: true }],
      ] as const) {
        for (const options of [
          { scopes: ['read'] },
          { contexts: ['USER'] as Contexts },
          { contexts: ['HOUSE'] as Contexts, side: 'house' as Side },
          { userId: beto, side: 'house' as Side },
        ]) {
          expect((await claude(name, args, options)).body.code, `${name} ${JSON.stringify(options)}`).toBe('FORBIDDEN')
        }
        expect((await claude(name, args, { userId: beto })).body.code).toBe('NOT_FOUND')
      }
      expect(await amounts(t)).toEqual([300, 300, 300])
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('asks for one reference and for something to change', async () => {
      const t = await transfer()
      for (const args of [{ amount: 5 }, { transfer_id: t.id, expense_id: t.expenseId, amount: 5 }, { transfer_id: t.id }]) {
        expect((await claude('update_house_transfer', args)).body.code).toBe('VALIDATION')
      }
      expect((await claude('undo_house_transfer', { expense_id: 2_000_000_000, confirm: true })).body.code).toBe('NOT_FOUND')
    })

    it('making one says when the personal wallet ended below zero', async () => {
      const made = await claude('transfer_to_house', {
        house_id: houseId, amount: 1250, user_wallet_name: 'BBVA', house_wallet_name: 'Banco',
        user_fortnight_id: await fortnight('user'), house_fortnight_id: await fortnight('house'),
      })
      expect(made.body).toMatchObject({ from_balance: -250, warning: 'BBVA quedó con saldo negativo: -$250.00.' })
      expect(await balances()).toEqual({ personal: -250, houseBank: 1750, houseCash: 50 })
    })

    it('says in Spanish why the expense of a transfer is locked', async () => {
      const t = await transfer()
      for (const args of [{ amount: 5 }, { is_paid: false }]) {
        const { body } = await claude('update_expense', { expense_id: t.expenseId, ...args })
        expect(body).toEqual({ error: TRANSFER_EXPENSE_LOCKED_MESSAGE, code: 'VALIDATION' })
      }
    })
  })

  describe('undo', () => {
    it.each(['user', 'house'] as const)('removes the three rows and both movements from the %s side', async (side) => {
      const t = await transfer()
      expect((await undo(t.id, await version(t.id, side), side)).status).toBe(200)
      expect(await amounts(t)).toEqual([null, null, null])
      expect(await balances()).toEqual(START)
    })

    it('gives money back only where it moved', async () => {
      const noHouse = await transfer(personal, null)
      await undo(noHouse.id, await version(noHouse.id))
      expect(await balances()).toEqual(START)
      const noPersonal = await transfer(null, houseBank)
      await undo(noPersonal.id, await version(noPersonal.id))
      expect(await balances()).toEqual(START)
      const nowhere = await transfer(null, null)
      await undo(nowhere.id, await version(nowhere.id))
      expect(await balances()).toEqual(START)
    })

    it('an old transfer with the wrong mark takes the money out of the house wallet', async () => {
      const t = await transfer()
      await forgetMark(t.incomeId)
      expect((await detail(t.id)).body).toMatchObject({ canReceive: false, house: { walletName: 'Banco', balance: 800 } })
      await undo(t.id, await version(t.id))
      expect(await balances()).toEqual(START)
    })

    it('twice at once and once more: the money comes back one time', async () => {
      const t = await transfer()
      const v = await version(t.id)
      const results = await Promise.all([undo(t.id, v), undo(t.id, v)])
      expect(results.map((r) => r.status).sort()).toEqual([200, 404])
      expect((await undo(t.id, v)).status).toBe(404)
      expect(await balances()).toEqual(START)
    })

    it('is refused when the transfer changed after the confirmation was read', async () => {
      const t = await transfer()
      const old = await version(t.id)
      await correct(t.id, { version: old, amount: 100 })
      expect((await undo(t.id, old)).status).toBe(409)
      expect(await amounts(t)).toEqual([100, 100, 100])
    })

    it('at the same time as an edit leaves the wallets right', async () => {
      const t = await transfer()
      const v = await version(t.id)
      await Promise.all([undo(t.id, v), correct(t.id, { version: v, amount: 100 })])
      const [amount] = await amounts(t)
      const moved = amount ?? 0
      expect([0, 100]).toContain(moved)
      expect(await balances()).toEqual({ personal: 1000 - moved, houseBank: 500 + moved, houseCash: 50 })
    })

    // Same as deleting any income: cash and debit may go below zero (MIC-21).
    it('leaves a house bank wallet below zero when the money was already spent', async () => {
      const t = await transfer()
      await as(() => prisma.wallet.update({ where: { id: houseBank }, data: { amount: 100 } }))
      expect((await undo(t.id, await version(t.id))).status).toBe(200)
      expect(await balances()).toEqual({ ...START, houseBank: -200 })
    })

    it('refuses to leave a goal below zero', async () => {
      const t = await transfer()
      await as(() => prisma.wallet.update({ where: { id: houseBank }, data: { amount: 100, type: 'GOAL', goal_amount: 900, goal_due_date: new Date('2027-12-01') } }))
      const result = await undo(t.id, await version(t.id))
      expect(result).toMatchObject({ status: 400, body: { error: expect.stringMatching(/saldo negativo/) } })
      expect(await amounts(t)).toEqual([300, 300, 300])
      expect(await balances()).toEqual({ ...TRANSFERRED, houseBank: 100 })
    })
  })

  describe('receive', () => {
    it.each(['user', 'house'] as const)('credits the chosen wallet once from the %s side', async (side) => {
      const t = await transfer(personal, null)
      expect((await receive(t.id, houseCash, side)).status).toBe(200)
      expect((await receive(t.id, houseCash, side)).status).toBe(409)
      expect((await receive(t.id, houseBank, side)).status).toBe(409)
      expect(await balances()).toEqual({ personal: 700, houseBank: 500, houseCash: 350 })
      expect((await halves(t)).income).toMatchObject({ wallet_id: houseCash, wallet_credited: true })
    })

    it('two receipts at once credit one wallet', async () => {
      const t = await transfer(personal, null)
      const results = await Promise.all([receive(t.id, houseBank), receive(t.id, houseCash)])
      expect(results.map((r) => r.status).sort()).toEqual([200, 409])
      const { houseBank: bank, houseCash: cash } = await balances()
      expect(bank + cash).toBe(850)
    })

    it.each([
      ['PUT /api/incomes', (id: number) =>
        putIncome(request(`/api/incomes?id=${id}`, 'PUT', { amount: 300, wallet_id: houseBank, category_id: categoryId }))],
      ['Claude', (id: number) =>
        as(() =>
          updateIncomeForOwner({
            id, ownerFilter: { user_id: null, house_id: houseId }, amount: 300, walletId: houseBank,
          }),
        ).catch(() => null)],
    ])('at the same time as %s credits once', async (_, other) => {
      for (let round = 0; round < 5; round += 1) {
        const before = await balances()
        const t = await transfer(null, null)
        await Promise.all([receive(t.id, houseCash), other(t.incomeId)])
        const after = await balances()
        expect(after.houseBank + after.houseCash).toBe(before.houseBank + before.houseCash + 300)
      }
    })

    it('does not credit an old transfer whose money is already in the house', async () => {
      const t = await transfer()
      await forgetMark(t.incomeId)
      expect((await receive(t.id, houseBank)).status).toBe(409)
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('refuses a wallet of someone else and a goal', async () => {
      const t = await transfer(personal, null)
      const goal = await as(() =>
        prisma.wallet.create({ data: { house_id: houseId, name: 'Viaje', type: 'GOAL', amount: 0, goal_amount: 100, goal_due_date: new Date('2027-12-01') } }),
      )
      expect((await receive(t.id, personal)).status).toBe(400)
      expect((await receive(t.id, goal.id)).status).toBe(400)
      expect((await halves(t)).income).toMatchObject({ wallet_id: null })
    })

    it('after receiving it, undo takes it out of that wallet', async () => {
      const t = await transfer(personal, null)
      await receive(t.id, houseCash)
      await undo(t.id, await version(t.id))
      expect(await balances()).toEqual(START)
    })
  })

  describe('another member', () => {
    it('sees why it is locked, but not the personal wallet, and cannot correct or undo it', async () => {
      const t = await transfer()
      const v = await version(t.id)
      signIn(beto)
      const seen = await detail(t.id)
      expect(seen).toMatchObject({ status: 200, body: { canChange: false, personal: null, userName: 'Ana' } })
      expect(JSON.stringify(seen.body)).not.toContain('BBVA')
      expect(seen.body.lockedReason).toMatch(/Ana/)
      expect((await correct(t.id, { version: v, amount: 1 })).status).toBe(403)
      expect((await undo(t.id, v)).status).toBe(403)
      expect(await amounts(t)).toEqual([300, 300, 300])
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('can receive it in the house, as any income of the house', async () => {
      const t = await transfer(personal, null)
      signIn(beto)
      expect((await detail(t.id)).body).toMatchObject({ canReceive: true })
      expect((await receive(t.id, houseBank)).status).toBe(200)
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('finds nothing from a personal account or a house that is not in the transfer', async () => {
      const t = await transfer()
      const v = await version(t.id)
      signIn(beto)
      const other = await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, () =>
        prisma.house.create({
          data: { name: 'Otra', owner_id: beto, members: { create: { user_id: beto, role: 'OWNER' } } },
        }),
      )
      for (const [side, ownerId] of [['user', beto], ['house', other.id]] as const) {
        expect((await detail(t.id, side, ownerId)).status).toBe(404)
        expect((await correct(t.id, { version: v, amount: 1 }, side, ownerId)).status).toBe(404)
        expect((await undo(t.id, v, side, ownerId)).status).toBe(404)
        expect((await receive(t.id, houseBank, side, ownerId)).status).toBe(404)
      }
      expect(await balances()).toEqual(TRANSFERRED)
    })

    it('someone who left the house can no longer move its money', async () => {
      const t = await transfer()
      const v = await version(t.id, 'user')
      await as(() => prisma.houseMember.deleteMany({ where: { house_id: houseId, user_id: ana } }))
      expect((await detail(t.id, 'user')).body).toMatchObject({ canChange: false, canReceive: false, house: null })
      expect((await correct(t.id, { version: v, amount: 1 }, 'user')).status).toBe(403)
      expect((await undo(t.id, v, 'user')).status).toBe(403)
      expect((await receive(t.id, houseBank, 'user')).status).toBe(403)
      expect(await balances()).toEqual(TRANSFERRED)
    })
  })

  it('Operaciones links both rows to their transfer, and only those', async () => {
    const t = await transfer()
    const page = (owner: { user_id: number; house_id: null } | { user_id: null; house_id: number }) =>
      loadTransactionsFirstPage(owner, transactionsPageQuerySchema.parse({}))
    await as(async () =>
      prisma.income.create({
        data: {
          house_id: houseId, fortnight_id: await fortnight('house'), amount: 9, source: 'Venta',
          received_at: new Date(), wallet_id: houseBank, wallet_credited: true,
        },
      }),
    )
    const mine = await page({ user_id: ana, house_id: null })
    expect(mine.rows).toMatchObject([{ id: t.expenseId, transferId: t.id }])
    const house = await page({ user_id: null, house_id: houseId })
    expect(house.rows.map((row) => [row.id === t.incomeId, row.transferId]).sort()).toEqual([[false, null], [true, t.id]])
  })

  it('records who undid it in the audit log', async () => {
    const t = await transfer()
    await undo(t.id, await version(t.id))
    const rows = await prisma.auditLog.findMany({
      where: { entity_type: 'Transfer', entity_id: String(t.id), action: 'DELETE' },
    })
    expect(rows).toMatchObject([{ actor_user_id: ana, source: 'WEB' }])
  })
})
