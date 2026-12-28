import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { TransactionRow } from '@/types/catalog'
import type { TransactionsPageRow } from '@/types/transactions-page'
import { DB_URL, closeTestPool } from './db-test-utils'

/**
 * The paged history must show the same rows, in the same order, as
 * `listPlanningTransactions` does for paid rows. The fixture holds the cases where
 * SQL and JavaScript could disagree: NULL sources, civil days near midnight in
 * Mexico City, equal timestamps, accents, LIKE wildcards and other owners.
 */
describe.skipIf(!DB_URL)('transactions page (DB)', () => {
  let service: typeof import('@/lib/finance/transactions-page.service')
  let listPlanningTransactions: typeof import('@/lib/finance/planning-transactions.service').listPlanningTransactions
  let parse: (query: Record<string, string>) => import('@/schemas/transactions-page.schema').TransactionsPageQuery
  let owner: { user_id: number; house_id: null }

  const TEXTS = ['ÑANDÚ 10', 'ñandú 9', '100% real', '100 real', 'a_b', 'aXb', 'c:\\temp', '', '7 Eleven', 'Época 2']
  const TIMES = ['00:00:00.000', '05:59:59.999', '06:00:00.000', '04:59:59.999', '23:59:59.999']
  const EXPENSES = 120

  beforeAll(async () => {
    const prisma = (await import('@/lib/prisma')).default
    const { runWithAuditActor } = await import('@/lib/server/audit/audit-context')
    const { transactionsPageQuerySchema } = await import('@/schemas/transactions-page.schema')
    service = await import('@/lib/finance/transactions-page.service')
    listPlanningTransactions = (await import('@/lib/finance/planning-transactions.service')).listPlanningTransactions
    parse = (query) => transactionsPageQuerySchema.parse(query)

    await runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const make = async (name: string) => {
        const user_id = (
          await prisma.user.create({ data: { name, email: `${name}-${randomUUID()}@example.test`, password: 'x' } })
        ).id
        const fortnights: number[] = []
        for (const month of [1, 7]) {
          fortnights.push(
            (
              await prisma.fortnight.create({
                data: { user_id, month, year: 2024, period: 'FIRST', label: 'Q1', start_date: new Date(0), end_date: new Date(0) },
              })
            ).id,
          )
        }
        const [cash, unnamed] = [
          (await prisma.wallet.create({ data: { user_id, name: 'Oro', type: 'CASH' } })).id,
          (await prisma.wallet.create({ data: { user_id, name: '', type: 'CASH' } })).id,
        ]
        const [a, b] = [
          (await prisma.category.create({ data: { user_id, name: 'Súper', icon: 'cart' } })).id,
          (await prisma.category.create({ data: { user_id, name: 'Súper', icon: 'bag' } })).id,
        ]
        const pay = (await prisma.category.create({ data: { user_id, name: 'Sueldo', icon: 'cash', kind: 'INCOME' } })).id
        const template = (await prisma.incomeTemplate.create({ data: { user_id, name: 'Nómina', wallet_id: cash, category_id: pay } })).id
        const at = (i: number) => new Date(`2024-0${1 + (i % 2) * 6}-${String(1 + (i % 9)).padStart(2, '0')}T${TIMES[i % 5]}Z`)
        await prisma.expense.createMany({
          data: Array.from({ length: EXPENSES }, (_, i) => ({
            user_id,
            fortnight_id: fortnights[i % 2]!,
            description: TEXTS[i % TEXTS.length]!,
            amount: ((i * 37) % 500) + 0.25,
            is_paid: i % 11 !== 0,
            wallet_debited: i % 5 !== 0,
            payment_date: i % 4 === 0 ? null : at(i),
            created_at: at(i % 7),
            category_id: [a, b, null][i % 3],
            wallet_id: [cash, unnamed, null][i % 3],
          })),
        })
        await prisma.income.createMany({
          data: Array.from({ length: 24 }, (_, i) => ({
            user_id,
            fortnight_id: fortnights[i % 2]!,
            source: [null, '__OVERRIDE__', 'Nómina', ''][i % 4],
            amount: i + 0.5,
            received_at: i > 21 ? new Date(Date.now() + 3 * 86_400_000) : at(i),
            wallet_id: i % 3 === 0 ? cash : null,
            income_template_id: i % 3 === 1 ? template : null,
            category_id: i % 4 === 2 ? a : null,
          })),
        })
        return user_id
      }
      owner = { user_id: await make('ana'), house_id: null }
      await make('beto')
    })
  })

  afterAll(closeTestPool)

  const allPages = async (query: Record<string, string>) => {
    const rows: TransactionsPageRow[] = []
    let total = 0
    do {
      const page = await service.listTransactionsPage(owner, parse({ ...query, offset: String(rows.length) }))
      total = page.total
      if (page.rows.length === 0) break
      rows.push(...page.rows)
    } while (rows.length < total)
    expect(rows).toHaveLength(total)
    return rows
  }
  const shown = (row: TransactionRow | TransactionsPageRow) =>
    [row.type, row.id, row.date, row.description, Number(row.amount), row.category, row.categoryIcon ?? null, row.paymentMethod].join('|')
  /** Rows with the same creation time have no defined order in the old query: compare those as a set. */
  const sameRows = (page: TransactionsPageRow[], old: TransactionRow[]) => {
    expect(page.map(shown).sort()).toEqual(old.map(shown).sort())
    expect(page.map((row) => `${row.date} ${row.type}`)).toEqual(old.map((row) => `${row.date} ${row.type}`))
  }

  it.each<Record<string, string>>([
    {},
    { type: 'expense' },
    { type: 'income' },
    { month: '7' },
    { month: '1', year: '2024', period: 'FIRST' },
    { period: 'SECOND' },
    { year: '1999' },
  ])('matches the unpaged history for %o', async (scope) => {
    const old = await listPlanningTransactions({
      ownerFilter: owner,
      ...scope,
      isPaid: true,
      excludeCreditInstallment: false,
    })
    sameRows(await allPages(scope), old)

    const options = await service.listTransactionFilterOptions(owner, parse(scope))
    const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort()
    expect(options.categories.map((c) => c.name)).toEqual(unique(old.map((row) => row.category)))
    expect(options.paymentMethods).toEqual(unique(old.map((row) => row.paymentMethod)))
  })

  it.each(['ñandú', '%', '_', '\\', 'ÉPOCA', ' 100 ', "'; --"])('searches %o like the browser did', async (q) => {
    const old = await listPlanningTransactions({ ownerFilter: owner, isPaid: true, excludeCreditInstallment: false })
    const needle = q.trim().toLowerCase()
    sameRows(await allPages({ q }), old.filter((row) => row.description.toLowerCase().includes(needle)))
  })

  it('filters by the category and payment method names on screen', async () => {
    const old = await listPlanningTransactions({ ownerFilter: owner, isPaid: true, excludeCreditInstallment: false })
    for (const category of ['Súper', 'Sueldo']) {
      const expected = old.filter((row) => row.category === category)
      expect(expected.some((row) => row.type === 'income')).toBe(true)
      sameRows(await allPages({ category }), expected)
    }
    for (const paymentMethod of ['Oro', 'Efectivo', 'Sin billetera']) {
      const expected = old.filter((row) => row.paymentMethod === paymentMethod)
      expect(expected.length).toBeGreaterThan(0)
      sameRows(await allPages({ paymentMethod }), expected)
    }
  })

  it('marks the rows whose delete gives money back to a wallet', async () => {
    const prisma = (await import('@/lib/prisma')).default
    const debited = await prisma.expense.findMany({
      where: { ...owner, is_paid: true, wallet_debited: true, wallet_id: { not: null } },
      select: { id: true },
    })
    const rows = await allPages({})
    const marked = rows.filter((row) => row.movesWallet)
    expect(marked.every((row) => row.type === 'expense')).toBe(true)
    expect(marked.map((row) => row.id).sort()).toEqual(debited.map((row) => row.id).sort())
    expect(marked.length).toBeLessThan(rows.filter((row) => row.type === 'expense').length)
  })

  it('sorts numbers inside text as numbers, and money as money', async () => {
    const text = (await allPages({ type: 'expense', sort: 'description' })).map((row) => row.description)
    expect([...new Set(text)].slice(0, 4)).toEqual(['', 'a_b', 'aXb', 'c:\\temp'])
    expect(text.indexOf('ñandú 9')).toBeLessThan(text.indexOf('ÑANDÚ 10'))
    expect(text.indexOf('ÑANDÚ 10')).toBeLessThan(text.indexOf('7 Eleven'))
    expect(text.indexOf('7 Eleven')).toBeLessThan(text.indexOf('100 real'))

    const amounts = (await allPages({ sort: 'amount', dir: 'desc' })).map((row) => row.amount)
    expect(amounts).toEqual([...amounts].sort((x, y) => y - x))
  })
  it('sends a history whole up to the limit, and one chunk above it', async () => {
    const prisma = (await import('@/lib/prisma')).default
    const { runWithAuditActor } = await import('@/lib/server/audit/audit-context')
    const { TRANSACTIONS_CHUNK_SIZE: CHUNK, TRANSACTIONS_WHOLE_MAX: MAX } = await import('@/types/transactions-page')
    const asSystem = <T>(run: () => Promise<T>) => runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, run)
    const user = await asSystem(() =>
      prisma.user.create({ data: { name: 'carla', email: `carla-${randomUUID()}@example.test`, password: 'x' } }),
    )
    const carla = { user_id: user.id, house_id: null } as const
    const fortnight = await asSystem(() =>
      prisma.fortnight.create({
        data: { user_id: user.id, month: 1, year: 2024, period: 'FIRST', label: 'Q1', start_date: new Date(0), end_date: new Date(0) },
      }),
    )
    let made = 0
    const add = (count: number) =>
      asSystem(() =>
        prisma.expense.createMany({
          data: Array.from({ length: count }, () => {
            const created_at = new Date(Date.UTC(2024, 0, 1, 12) + (made += 1) * 3_600_000)
            return { user_id: user.id, fortnight_id: fortnight.id, description: `Gasto ${made}`, amount: made, is_paid: true, created_at }
          }),
        }),
      )
    const check = async (total: number, sent: number, query: Record<string, string> = {}) => {
      const first = await service.loadTransactionsFirstPage(carla, parse(query))
      const old = await listPlanningTransactions({ ownerFilter: carla, ...query, isPaid: true, excludeCreditInstallment: false })
      expect(old).toHaveLength(total)
      expect(first.total).toBe(total)
      expect(first.rows.map(shown)).toEqual(old.slice(0, sent).map(shown))
    }

    await check(0, 0)
    await add(CHUNK - 1)
    await check(CHUNK - 1, CHUNK - 1)
    await add(MAX - CHUNK + 1)
    await check(MAX, MAX)
    await add(1)
    await check(MAX + 1, CHUNK)
    await check(0, 0, { year: '1999' })
    // The paged route keeps its size on both sides of the limit.
    expect((await service.listTransactionsPage(carla, parse({}))).rows).toHaveLength(CHUNK)
    await asSystem(() => prisma.expense.deleteMany({ where: { user_id: user.id, description: 'Gasto 1' } }))
    await check(MAX, MAX)
    expect((await service.listTransactionsPage(carla, parse({}))).rows).toHaveLength(CHUNK)
  })
})
