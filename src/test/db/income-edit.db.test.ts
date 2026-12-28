import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import prisma from '@/lib/prisma'
import { formatCalendarDate, parseCalendarDate } from '@/lib/calendar-dates'
import {
  createIncomeForOwner,
  deleteIncomeForOwner,
  editIncomeForOwner,
  getIncomeDetailForOwner,
} from '@/lib/finance/income.service'
import { resolveOrCreateFortnight } from '@/lib/fortnights'
import { createUserToHouseTransfer } from '@/lib/finance/transfer.service'
import { runWithAuditActor } from '@/lib/server/audit/audit-context'
import { DB_URL, closeTestPool, testPool } from './db-test-utils'

/** Editing and deleting incomes against real rows: balances, quincena, locks and audit. */
describe.skipIf(!DB_URL)('income edit and delete (DB)', () => {
  let userId: number
  let owner: { user_id: number; house_id: null }
  let bbva: number
  let cash: number
  let goal: number

  const as = <T>(fn: () => Promise<T>) =>
    runWithAuditActor({ source: 'WEB', userId, actorName: 'Ana' }, fn)
  const wallet = (name: string, type: 'CASH' | 'DEBIT_CARD' | 'GOAL', amount: number) =>
    prisma.wallet.create({ data: { ...owner, name, type, amount, ...(type === 'GOAL' ? { goal_amount: 5000, goal_due_date: parseCalendarDate('2027-12-01') } : {}) } }).then(({ id }) => id)
  const balances = async () => {
    const rows = await prisma.wallet.findMany({ where: { id: { in: [bbva, cash] } } })
    const of = (id: number) => Number(rows.find((row) => row.id === id)?.amount)
    return { bbva: of(bbva), cash: of(cash) }
  }
  const quincenaOf = async (id: number) => {
    const { fortnight, received_at } = await prisma.income.findUniqueOrThrow({
      where: { id },
      include: { fortnight: true },
    })
    return `${formatCalendarDate(received_at)} ${fortnight.year}-${fortnight.month} ${fortnight.period}`
  }
  const december = () =>
    resolveOrCreateFortnight({ ownerType: 'user', ownerId: userId, year: 2026, month: 12, period: 'FIRST' })
  const credited = async (amount = 500) =>
    (
      await createIncomeForOwner(owner, {
        fortnightId: (await december()).id, walletId: bbva, amount, description: 'Nómina', receivedAt: '2026-12-05',
      })
    ).income_id
  const planned = async (walletId: number | null) =>
    (
      await prisma.income.create({
        data: {
          ...owner, amount: 500, source: 'Nómina', received_at: parseCalendarDate('2026-12-05'),
          fortnight_id: (await december()).id, wallet_id: walletId,
        },
      })
    ).id

  beforeEach(async () => {
    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const user = await prisma.user.create({
        data: { name: 'Ana', email: `income-${randomUUID()}@example.test`, password: 'x' },
      })
      userId = user.id
      owner = { user_id: userId, house_id: null }
      bbva = await wallet('BBVA', 'DEBIT_CARD', 1000)
      cash = await wallet('Efectivo', 'CASH', 200)
      goal = await wallet('Viaje', 'GOAL', 0)
    })
  })
  afterAll(closeTestPool)

  it('a new amount moves only the difference', async () => {
    const id = await as(() => credited())
    expect(await balances()).toEqual({ bbva: 1500, cash: 200 })
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, amount: 620.35 }))
    expect(await balances()).toEqual({ bbva: 1620.35, cash: 200 })
  })

  it('a new wallet takes the money along, with a new amount at once', async () => {
    const id = await as(() => credited())
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, walletId: cash, amount: 700 }))
    expect(await balances()).toEqual({ bbva: 1000, cash: 900 })
  })

  it.each([
    ['2026-12-20', '2026-12-20 2026-12 SECOND'],
    ['2026-12-31', '2026-12-31 2027-1 FIRST'],
    ['2026-11-14', '2026-11-14 2026-11 FIRST'],
  ])('a new date %s moves it to its quincena and no balance', async (date, expected) => {
    const id = await as(() => credited())
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, receivedAt: date }))
    expect(await quincenaOf(id)).toBe(expected)
    expect(await balances()).toEqual({ bbva: 1500, cash: 200 })
  })

  it('a new name changes nothing else', async () => {
    const id = await as(() => credited())
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, source: 'Aguinaldo' }))
    expect(await quincenaOf(id)).toBe('2026-12-05 2026-12 FIRST')
    expect((await getIncomeDetailForOwner(id, owner)).name).toBe('Aguinaldo')
    expect(await balances()).toEqual({ bbva: 1500, cash: 200 })
  })

  it('a planned income never moves money, edited or deleted', async () => {
    for (const start of [bbva, null]) {
      const id = await as(() => planned(start))
      await as(() =>
        editIncomeForOwner({ id, ownerFilter: owner, amount: 900, walletId: cash, receivedAt: '2026-12-20' }),
      )
      const row = await prisma.income.findUniqueOrThrow({ where: { id } })
      expect(row).toMatchObject({ wallet_id: cash, wallet_credited: false })
      expect(await balances()).toEqual({ bbva: 1000, cash: 200 })
      await as(() => deleteIncomeForOwner(id, owner))
      expect(await prisma.income.findUnique({ where: { id } })).toBeNull()
      expect(await balances()).toEqual({ bbva: 1000, cash: 200 })
    }
  })

  it('deleting a credited income gives the money back once, even when asked twice at once', async () => {
    const id = await as(() => credited())
    const results = await Promise.allSettled([1, 2].map(() => as(() => deleteIncomeForOwner(id, owner))))
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
    expect(await balances()).toEqual({ bbva: 1000, cash: 200 })
  })

  it('two edits at once leave the balance that matches the income', async () => {
    const id = await as(() => credited())
    await Promise.allSettled(
      [600, 800].map((amount) => as(() => editIncomeForOwner({ id, ownerFilter: owner, amount }))),
    )
    const { amount } = await prisma.income.findUniqueOrThrow({ where: { id } })
    expect((await balances()).bbva).toBe(1000 + Number(amount))
  })

  it('refuses a goal wallet and leaves everything as it was', async () => {
    const id = await as(() => credited())
    await expect(
      as(() => editIncomeForOwner({ id, ownerFilter: owner, walletId: goal, receivedAt: '2026-12-20' })),
    ).rejects.toThrow(/efectivo o débito/)
    expect(await quincenaOf(id)).toBe('2026-12-05 2026-12 FIRST')
    expect(await balances()).toEqual({ bbva: 1500, cash: 200 })
  })

  it('refuses the manual override and an income that comes from a transfer', async () => {
    const override = await as(() => planned(null))
    await as(() => prisma.income.update({ where: { id: override }, data: { source: '__OVERRIDE__' } }))
    await expect(as(() => editIncomeForOwner({ id: override, ownerFilter: owner, amount: 1 }))).rejects.toThrow(/ajuste manual/)
    await expect(as(() => deleteIncomeForOwner(override, owner))).rejects.toThrow(/ajuste manual/)

    const house = await as(() => prisma.house.create({ data: { name: 'Casa', owner_id: userId } }))
    const houseOwner = { user_id: null, house_id: house.id }
    const { house_income_id: id } = await as(async () =>
      createUserToHouseTransfer({
        userId, houseId: house.id, amount: 300,
        userFortnightId: (await december()).id,
        houseFortnightId: (
          await resolveOrCreateFortnight({ ownerType: 'house', ownerId: house.id, year: 2026, month: 12, period: 'FIRST' })
        ).id,
      }),
    )
    await expect(as(() => editIncomeForOwner({ id: id!, ownerFilter: houseOwner, amount: 1 }))).rejects.toThrow(/transferencia/)
    await expect(as(() => deleteIncomeForOwner(id!, houseOwner))).rejects.toThrow(/transferencia/)
    expect((await getIncomeDetailForOwner(id!, houseOwner)).lockedReason).toMatch(/transferencia/)
  })

  it('writes the edit and the delete to the audit log under the user', async () => {
    const id = await as(() => credited())
    await as(() => editIncomeForOwner({ id, ownerFilter: owner, amount: 600 }))
    await as(() => deleteIncomeForOwner(id, owner))
    const { rows } = await testPool().query(
      `SELECT action::text, actor_user_id FROM "AuditLog" WHERE entity_type = 'Income' AND entity_id = $1 ORDER BY id`,
      [String(id)],
    )
    expect(rows).toEqual(['CREATE', 'UPDATE', 'DELETE'].map((action) => ({ action, actor_user_id: userId })))
  })
})
