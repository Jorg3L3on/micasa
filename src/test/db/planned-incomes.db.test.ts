import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import prisma from '@/lib/prisma'
import { addCalendarDays, parseCalendarDate, todayCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { resolveOrCreateFortnight } from '@/lib/fortnights'
import { createIncomeForOwner, deleteIncomeForOwner, editIncomeForOwner, updateIncomeForOwner } from '@/lib/finance/income.service'
import { expandIncomeTemplatesForFortnight } from '@/lib/finance/template.service'
import { loadTransactionsFirstPage } from '@/lib/finance/transactions-page.service'
import { createUserToHouseTransfer } from '@/lib/finance/transfer.service'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'
import { transactionsPageQuerySchema } from '@/schemas/transactions-page.schema'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth', () => ({ auth }))

import { POST as addIncome, PUT as receiveIncome } from '@/app/api/incomes/route'
import { POST as addWalletIncome } from '@/app/api/wallets/[id]/incomes/route'
import { PUT as overrideAmount } from '@/app/api/fortnights/[id]/override-amount/route'

/** Operaciones lists an income once it is received, and never hides one that may have been. */
describe.skipIf(!DB_URL)('planned incomes in Operaciones (DB)', () => {
  const PAST = addCalendarDays(todayCalendarDate(), -20)
  const FUTURE = addCalendarDays(todayCalendarDate(), 20)
  /** Before `wallet_credited` existed. */
  const OLD = '2026-08-05'

  let userId: number
  let owner: { user_id: number; house_id: null }
  let bank: number
  let category: number

  const as = <T>(fn: () => Promise<T>) => runWithAuditActor({ source: 'WEB', userId, actorName: 'Ana' }, fn)
  const fortnight = async (ymd: string, who: { ownerType: 'user' | 'house'; ownerId: number } = { ownerType: 'user', ownerId: userId }) =>
    (await as(() => resolveOrCreateFortnight({ ...who, ...getCalendarFortnightRefForYmd(ymd) }))).id
  const request = (path: string, method: string, body: unknown) =>
    new NextRequest(`http://localhost${path}${path.includes('?') ? '&' : '?'}ownerType=user&ownerId=${userId}`, {
      method,
      body: JSON.stringify(body),
    })
  const idOf = async (response: Response) => {
    const body = await response.json()
    expect(response.ok, JSON.stringify(body)).toBe(true)
    return body.id as number
  }

  const load = (query: Record<string, string> = {}, who: { user_id: number | null; house_id: number | null } = owner) =>
    loadTransactionsFirstPage(who as typeof owner, transactionsPageQuerySchema.parse(query))
  const shown = async (query: Record<string, string> = {}) => {
    const page = await load({ type: 'income', ...query })
    expect(page.total).toBe(page.rows.length)
    expect(page.paymentMethods).toEqual([...new Set(page.rows.map((row) => row.paymentMethod))].sort())
    return page.rows.map((row) => row.id)
  }

  const planByHand = async (date: string) =>
    idOf(
      await addIncome(
        request('/api/incomes', 'POST', {
          amount: 500, source: 'Bono', received_at: date, category_id: category, wallet_id: bank, planned: true,
        }),
      ),
    )
  const planFromTemplate = async (date: string, source: string | null = 'Nómina') => {
    const template = await as(() =>
      prisma.incomeTemplate.create({
        data: {
          ...owner, name: 'Sueldo', source, suggested_amount: 9000, category_id: category,
          applies_first_fortnight: true, applies_second_fortnight: true,
        },
      }),
    )
    const fortnightId = await fortnight(date)
    await as(() => expandIncomeTemplatesForFortnight(fortnightId, getCalendarFortnightRefForYmd(date).period))
    const row = await prisma.income.findFirstOrThrow({ where: { income_template_id: template.id } })
    return row.id
  }
  const receive = async (id: number) =>
    idOf(
      await receiveIncome(
        request(`/api/incomes?id=${id}`, 'PUT', { amount: 500, wallet_id: bank, category_id: category }),
      ),
    )
  /** A row from before the audit log: no trigger ran, so nothing says how it was made. */
  const oldRow = async (row: { date: string; template?: number; wallet?: number; credited?: boolean }) => {
    const fortnightId = await fortnight(row.date)
    const client = await testPool().connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL session_replication_role = replica')
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO "Income" (user_id, fortnight_id, amount, source, received_at, income_template_id, wallet_id, wallet_credited, category_id)
         VALUES ($1, $2, 700, 'Antiguo', $3, $4, $5, $6, $7) RETURNING id`,
        [userId, fortnightId, `${row.date} 12:00`, row.template ?? null, row.wallet ?? null, row.credited ?? false, category],
      )
      await client.query('COMMIT')
      return rows[0]!.id
    } finally {
      client.release()
    }
  }
  const template = async () =>
    (await as(() => prisma.incomeTemplate.create({ data: { ...owner, name: 'Vieja', source: 'Antiguo' } }))).id

  beforeEach(async () => {
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const email = `planned-${randomUUID()}@example.test`
      userId = (await prisma.user.create({ data: { name: 'Ana', email, password: 'x' } })).id
      owner = { user_id: userId, house_id: null }
      bank = (await prisma.wallet.create({ data: { ...owner, name: 'BBVA', type: 'DEBIT_CARD', amount: 1000 } })).id
      category = (await prisma.category.create({ data: { ...owner, name: 'Salario', kind: 'INCOME' } })).id
      auth.mockResolvedValue({ user: { id: String(userId), name: 'Ana', email }, sid: randomUUID() })
    })
  })
  afterAll(closeTestPool)

  describe.each([
    ['added by hand', planByHand],
    ['created from a template', planFromTemplate],
    ['created from a template with no source', (date: string) => planFromTemplate(date, null)],
  ])('a planned income %s', (_name, plan) => {
    it.each([['after', PAST], ['before', FUTURE]])('is hidden %s its date and appears once received', async (_when, date) => {
      const id = await plan(date)
      expect(await shown()).toEqual([])
      expect((await load()).total).toBe(0)

      await receive(id)
      expect(await shown()).toEqual([id])
      expect(await shown({ paymentMethod: 'BBVA' })).toEqual([id])
    })
  })

  it('names a received income without source by its template, also in search and sort', async () => {
    const id = await planFromTemplate(PAST, null)
    await receive(id)
    const page = await load({ q: 'sueldo', sort: 'description' })
    expect(page.rows.map((row) => [row.id, row.description])).toEqual([[id, 'Sueldo']])
  })

  it('stays hidden when edited, and a deleted one leaves nothing', async () => {
    const id = await planByHand(PAST)
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, amount: 800, receivedAt: addCalendarDays(PAST, -5) }))
    expect(await shown()).toEqual([])
    await as(() => deleteIncomeForOwner(id, owner))
    expect(await shown()).toEqual([])
  })

  it('a received income can be edited and deleted, and the money follows', async () => {
    const id = await planByHand(PAST)
    await receive(id)
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, amount: 650, source: 'Aguinaldo' }))
    expect((await load()).rows).toMatchObject([{ id, amount: 650, description: 'Aguinaldo' }])
    await as(() => deleteIncomeForOwner(id, owner))
    expect((await load()).total).toBe(0)
    const { amount } = await prisma.wallet.findUniqueOrThrow({ where: { id: bank } })
    expect(Number(amount)).toBe(1000)
  })

  it('incomes that are received when added always show', async () => {
    const quick = await idOf(
      await addWalletIncome(
        request(`/api/wallets/${bank}/incomes`, 'POST', { date: PAST, amount: 90, source: 'Venta', category_id: category }),
        { params: Promise.resolve({ id: String(bank) }) },
      ),
    )
    const payroll = await idOf(
      await addIncome(
        request('/api/incomes', 'POST', {
          fortnight_id: await fortnight(PAST), amount: 500, source: 'Nómina', received_at: PAST,
          wallet_id: bank, category_id: category,
        }),
      ),
    )
    const { income_id: agent } = await as(async () =>
      createIncomeForOwner(owner, { fortnightId: await fortnight(PAST), walletId: bank, amount: 40, receivedAt: PAST }),
    )
    expect((await shown()).sort()).toEqual([quick, payroll, agent].sort())
  })

  it('the MCP update also receives a planned income', async () => {
    const id = await planByHand(PAST)
    await as(() => updateIncomeForOwner({ id, ownerFilter: owner, amount: 500 }))
    expect(await shown()).toEqual([id])
  })

  it('a received income stays when its credited mark is lost', async () => {
    const id = await planByHand(PAST)
    await receive(id)
    await as(() => prisma.income.update({ where: { id }, data: { wallet_id: null, wallet_credited: false } }))
    expect(await shown()).toEqual([id])
  })

  it.each([[true], [false]])('a transfer to the house shows there (with wallet: %s)', async (withWallet) => {
    const house = await as(() => prisma.house.create({ data: { name: 'Casa', owner_id: userId } }))
    const houseOwner = { user_id: null, house_id: house.id }
    const wallet = await as(() => prisma.wallet.create({ data: { ...houseOwner, name: 'Casa', type: 'CASH' } }))
    const { house_income_id } = await as(async () =>
      createUserToHouseTransfer({
        userId, houseId: house.id, amount: 300, date: parseCalendarDate(PAST),
        userFortnightId: await fortnight(PAST),
        houseFortnightId: await fortnight(PAST, { ownerType: 'house', ownerId: house.id }),
        ...(withWallet ? { houseWalletId: wallet.id } : {}),
      }),
    )
    expect((await load({}, houseOwner)).rows.map((row) => row.id)).toEqual([house_income_id])
  })

  it('never shows the manual override', async () => {
    const id = await fortnight(PAST)
    const ref = getCalendarFortnightRefForYmd(PAST)
    const response = await overrideAmount(
      request(`/api/fortnights/${id}/override-amount`, 'PUT', { amount: 100, year: ref.year, month: ref.month }),
      { params: Promise.resolve({ id: String(id) }) },
    )
    expect(response.status).toBe(200)
    expect(await prisma.income.count({ where: { ...owner, source: '__OVERRIDE__' } })).toBe(1)
    expect(await shown()).toEqual([])
  })

  describe('rows older than the audit log', () => {
    it('keeps every income that may have been received', async () => {
      const ids = [
        await oldRow({ date: OLD }),
        await oldRow({ date: OLD, template: await template() }),
        await oldRow({ date: OLD, wallet: bank, credited: true }),
        // Same data as a quick wallet income of those days: it may be either.
        await oldRow({ date: '2026-10-05', wallet: bank }),
      ]
      expect((await shown()).sort()).toEqual(ids.sort())
    })

    it('hides a scheduled one dated after the mark existed, until received', async () => {
      const id = await oldRow({ date: '2026-10-15', template: await template() })
      expect(await shown()).toEqual([])
      await receive(id)
      expect(await shown()).toEqual([id])
    })

    it('keeps an old scheduled one that was moved to a later date', async () => {
      const id = await oldRow({ date: OLD, template: await template() })
      await as(() => editIncomeForOwner({ id, ownerFilter: owner, receivedAt: '2026-10-15' }))
      expect(await shown()).toEqual([id])
    })
  })

  it('keeps a row written outside the app', async () => {
    const { id } = await runWithAuditActor({ source: 'SYSTEM', label: 'script' }, async () =>
      prisma.income.create({
        data: { ...owner, amount: 5, source: 'Script', received_at: parseCalendarDate(PAST), fortnight_id: await fortnight(PAST) },
      }),
    )
    expect(await shown()).toEqual([id])
  })
})
