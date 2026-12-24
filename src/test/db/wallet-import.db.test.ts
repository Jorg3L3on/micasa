import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseCalendarDate } from '@/lib/calendar-dates'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { parseWalletImportCsv } from '@/lib/finance/parse-wallet-import-csv'
import { DB_URL, auditRowsSince, closeTestPool, testPool, type AuditRow } from './db-test-utils'

/** Random files to compare; raise it for a longer local run. */
const RANDOM_FILES = Number(process.env.WALLET_IMPORT_FILES ?? 8)

const HEADER = 'date,description,amount,category,type'
const INSUFFICIENT = 'Saldo insuficiente en la billetera'

/** Small seeded generator, so a failing file can be reproduced. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

describe.skipIf(!DB_URL)('wallet CSV import (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let expenseService: typeof import('@/lib/finance/expense.service')
  let accounting: typeof import('@/lib/finance/wallet-accounting')
  let fortnights: typeof import('@/lib/fortnights')
  let importer: typeof import('@/lib/finance/wallet-import.service')

  type Owner = { userId: number; walletId: number }

  const as = <T,>(owner: Owner, fn: () => Promise<T>) =>
    audit.runWithAuditActor(
      { source: 'WEB', userId: owner.userId, actorName: 'Importa', sessionId: randomUUID() },
      fn,
    )

  const newOwner = (balance: string): Promise<Owner> =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const user = await prisma.user.create({
        data: { name: 'Importa', email: `wallet-import-${randomUUID()}@example.test`, password: 'x' },
      })
      const wallet = await prisma.wallet.create({
        data: { name: 'Débito', type: 'DEBIT_CARD', amount: balance, user_id: user.id },
      })
      for (const name of ['Despensa', 'Café']) {
        await prisma.category.create({ data: { name, user_id: user.id } })
      }
      return { userId: user.id, walletId: wallet.id }
    })

  const runImport = (owner: Owner, csv: string) =>
    as(owner, () =>
      importer.importWalletMovements({
        walletId: owner.walletId,
        ownerType: 'user',
        ownerId: owner.userId,
        ownerFilter: { user_id: owner.userId, house_id: null },
        csv,
      }),
    )

  /** The import as it worked before: one transaction per row through createExpense. */
  const runRowByRow = (owner: Owner, csv: string) =>
    as(owner, async () => {
      const { rows, issues } = parseWalletImportCsv(csv)
      const errors = [...issues]
      let imported = 0
      const categories = await prisma.category.findMany({ where: { user_id: owner.userId, house_id: null } })
      const categoryByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]))
      for (const row of rows) {
        try {
          const fortnight = await fortnights.resolveOrCreateFortnight({
            ownerType: 'user',
            ownerId: owner.userId,
            ...getCalendarFortnightRefForYmd(row.date),
          })
          if (row.type === 'expense') {
            const categoryId = categoryByName.get(row.category.toLowerCase())
            if (categoryId == null) {
              errors.push({ line: row.line, message: `Categoría "${row.category}" no encontrada` })
              continue
            }
            await expenseService.createExpense({
              fortnightId: fortnight.id,
              categoryId,
              description: row.description,
              amount: row.amount,
              isPaid: true,
              paymentDate: row.date,
              expenseTemplateId: null,
              walletId: owner.walletId,
            })
          } else {
            await prisma.$transaction(async (tx) => {
              await tx.income.create({
                data: {
                  fortnight_id: fortnight.id,
                  amount: row.amount,
                  source: row.description,
                  received_at: parseCalendarDate(row.date),
                  wallet_id: owner.walletId,
                  user_id: owner.userId,
                  house_id: null,
                },
              })
              await accounting.applyWalletAmountDelta(tx, owner.walletId, row.amount)
            })
          }
          imported++
        } catch (error) {
          errors.push({ line: row.line, message: (error as Error).message })
        }
      }
      return { imported, skipped: errors.length, errors }
    })

  const query = async <T extends object>(text: string, params: unknown[]) =>
    (await testPool().query<T>(text, params)).rows

  const balanceOf = async (owner: Owner) =>
    (await query<{ amount: string }>(`SELECT amount::text FROM "Wallet" WHERE id = $1`, [owner.walletId]))[0]!.amount

  /** Everything the import wrote, without ids. */
  const state = async (owner: Owner) => {
    const table = (name: 'Expense' | 'Income') =>
      query<{ row: Record<string, unknown> }>(
        `SELECT to_jsonb(t) - '{id,created_at,user_id,wallet_id,fortnight_id,category_id}'::text[]
                || jsonb_build_object('fortnight', f.year || '-' || f.month || '-' || f.period, 'category', c.name,
                     'own', t.user_id = $1 AND t.wallet_id = $2 AND f.user_id = $1) AS row
           FROM "${name}" t JOIN "Fortnight" f ON f.id = t.fortnight_id LEFT JOIN "Category" c ON c.id = t.category_id
          WHERE t.user_id = $1 ORDER BY t.id`,
        [owner.userId, owner.walletId],
      )
    return {
      balance: await balanceOf(owner),
      expenses: await table('Expense'),
      incomes: await table('Income'),
      fortnights: await query(
        `SELECT year, month, period::text, label, start_date::text, end_date::text, closed
           FROM "Fortnight" WHERE user_id = $1 ORDER BY id`,
        [owner.userId],
      ),
    }
  }

  /** Movement names oldest first, by created_at like the app's lists. */
  const listed = async (owner: Owner) =>
    (
      await query<{ text: string }>(
        `SELECT text FROM (SELECT description AS text, created_at FROM "Expense" WHERE user_id = $1
           UNION ALL SELECT source, created_at FROM "Income" WHERE user_id = $1) m ORDER BY created_at, text`,
        [owner.userId],
      )
    ).map((r) => r.text)

  const maxId = async () =>
    (await query<{ id: string }>(`SELECT coalesce(max(id), 0)::text AS id FROM "AuditLog"`, []))[0]!.id
  const auditSince = async (since: string, owner: Owner): Promise<AuditRow[]> => {
    const client = await testPool().connect()
    try {
      return (await auditRowsSince(client, since)).filter((r) => r.actor_user_id === owner.userId)
    } finally {
      client.release()
    }
  }

  const expectSame = async (balance: string, csv: string) => {
    const [before, after] = [await newOwner(balance), await newOwner(balance)]
    const expected = await runRowByRow(before, csv)
    expect(await runImport(after, csv), csv).toEqual(expected)
    expect(await state(after), csv).toEqual(await state(before))
    return expected
  }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    expenseService = await import('@/lib/finance/expense.service')
    accounting = await import('@/lib/finance/wallet-accounting')
    fortnights = await import('@/lib/fortnights')
    importer = await import('@/lib/finance/wallet-import.service')
  })

  afterAll(async () => {
    await closeTestPool()
  })

  it('accepts and rejects the same rows as the row-by-row import', async () => {
    const result = await expectSame(
      '100.00',
      [
        HEADER,
        '2026-11-30,fin de mes,10.50,Despensa,expense',
        '2026-12-01,sin saldo,89.51,Despensa,expense',
        '2026-12-02,sueldo,200.25,,income',
        '2026-12-14,exacto,289.75,despensa,expense',
        '2026-12-15,cero,0.01,Café,expense',
        '2026-12-15,otra,5,NoExiste,expense',
        '2027-05-05,quincena sin gastos,5,NoExiste,expense',
        '2026-12-31,"coma, y ""comillas""",33.33,CAFÉ,income',
        '2026-13-01,mes 13,1,Despensa,expense',
        '2026-13-20,mes 13,1,,income',
        '2026-00-10,mes 0,1,Despensa,expense',
        '2026-02-30,gasto sin día,2,Despensa,expense',
        '2026-02-30,ingreso sin día,2,,income',
        '9999-12-31,año 10000,1,Despensa,expense',
        '2026-12-03,monto cero,0,Despensa,expense',
        '2026-12-03,milésimas,1.004,Despensa,expense',
        '2026-12-03,menos de un centavo,0.004,Despensa,expense',
        '2028-02-29,bisiesto,1.25,Despensa,expense',
      ].join('\n'),
    )
    expect(result.imported).toBe(8)
    expect(result.errors.filter((e) => e.message === INSUFFICIENT)).toHaveLength(2)
  })

  it(`gives the same result on ${RANDOM_FILES} random files`, async () => {
    for (let file = 0; file < RANDOM_FILES; file++) {
      const random = seeded(file)
      const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]!
      const pad = (n: number) => String(n).padStart(2, '0')
      const rows = Array.from({ length: 1 + Math.floor(random() * 40) }, (_, i) =>
        [
          `2026-${pad(1 + Math.floor(random() * 12.3))}-${pad(1 + Math.floor(random() * 31))}`,
          `mov ${i}`,
          (Math.ceil(random() * 9000) / 100).toFixed(2),
          pick(['Despensa', 'despensa', 'Café', 'Café', 'Otra']),
          pick(['expense', 'expense', 'income']),
        ].join(','),
      )
      await expectSame((random() * 200).toFixed(2), [HEADER, ...rows].join('\n'))
    }
  }, 600_000)

  it('writes one audit row per movement and one for the wallet', async () => {
    const owner = await newOwner('100.00')
    const since = await maxId()
    await runImport(
      owner,
      [HEADER, '2026-11-03,a,10,Despensa,expense', '2026-11-04,b,20.50,Café,expense', '2026-11-05,c,5,,income'].join('\n'),
    )
    const rows = await auditSince(since, owner)
    const count = (type: string, action: string) =>
      rows.filter((r) => r.entity_type === type && r.action === action).length
    expect(count('Expense', 'CREATE')).toBe(2)
    expect(count('Income', 'CREATE')).toBe(1)
    expect(count('Fortnight', 'CREATE')).toBe(1)
    expect(rows).toHaveLength(5)
    const wallet = rows.find((r) => r.entity_type === 'Wallet')!
    expect(wallet).toMatchObject({ action: 'UPDATE', changed_fields: ['amount'], entity_id: String(owner.walletId) })
    expect([Number(wallet.before!.amount), Number(wallet.after!.amount)]).toEqual([100, 74.5])
    expect(new Set(rows.map((r) => r.batch_id)).size).toBe(1)
    expect(rows.some((r) => r.metadata?.missing_actor)).toBe(false)
  })

  it('saves nothing when the database fails part way', async () => {
    const owner = await newOwner('100.00')
    const suffix = randomUUID().replaceAll('-', '')
    const pool = testPool()
    // Fails on the last insert, after the expenses are already in.
    await pool.query(`CREATE FUNCTION fail_${suffix}() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'boom'; END $$`)
    await pool.query(`CREATE TRIGGER fail_${suffix} BEFORE INSERT ON "Income" FOR EACH ROW
      WHEN (NEW.user_id = ${owner.userId}) EXECUTE FUNCTION fail_${suffix}()`)
    const since = await maxId()
    const csv = [HEADER, '2026-11-03,a,10,Despensa,expense', '2026-11-05,c,5,,income'].join('\n')
    try {
      await expect(runImport(owner, csv)).rejects.toThrow('boom')
    } finally {
      await pool.query(`DROP TRIGGER fail_${suffix} ON "Income"`)
      await pool.query(`DROP FUNCTION fail_${suffix}()`)
    }
    const after = await state(owner)
    expect([after.balance, after.expenses, after.incomes]).toEqual(['100.00', [], []])
    expect((await auditSince(since, owner)).map((r) => r.entity_type)).toEqual(['Fortnight'])

    // The same file can be sent again without duplicating anything.
    expect(await runImport(owner, csv)).toEqual({ imported: 2, skipped: 0, errors: [] })
    expect(await balanceOf(owner)).toBe('95.00')
  })

  it('imports 2000 rows', async () => {
    const owner = await newOwner('50000.00')
    const rows = Array.from(
      { length: 2000 },
      (_, i) => `2026-${String(1 + (i % 12)).padStart(2, '0')}-10,m${i},10.01,Despensa,${i % 2 ? 'expense' : 'income'}`,
    )
    expect((await runImport(owner, [HEADER, ...rows].join('\n'))).imported).toBe(2000)
    const after = await state(owner)
    expect([after.balance, after.expenses.length, after.incomes.length]).toEqual(['50000.00', 1000, 1000])
    expect(await listed(owner)).toEqual(rows.map((_, i) => `m${i}`))
  })

  it('never spends the same balance in two imports at once', async () => {
    const owner = await newOwner('100.00')
    const csv = [HEADER, '2026-11-03,a,60,Despensa,expense', '2026-11-20,b,30,Café,expense'].join('\n')
    // Hold the wallet until both imports wait for it, so they really overlap.
    const blocker = await testPool().connect()
    let pending: ReturnType<typeof runImport>[] = []
    try {
      await blocker.query('BEGIN')
      await blocker.query(`UPDATE "Wallet" SET amount = amount WHERE id = $1`, [owner.walletId])
      pending = [runImport(owner, csv), runImport(owner, csv)]
      await expect
        .poll(
          async () =>
            (
              await query<{ n: number }>(
                `SELECT count(*)::int AS n FROM pg_stat_activity
                  WHERE datname = current_database() AND wait_event_type = 'Lock'`,
                [],
              )
            )[0]!.n,
          { timeout: 10_000 },
        )
        .toBe(2)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
    }
    const results = await Promise.all(pending)
    expect(results.map((r) => r.imported).sort()).toEqual([0, 2])
    expect(results.flatMap((r) => r.errors).map((e) => e.message)).toEqual([INSUFFICIENT, INSUFFICIENT])
    expect(await balanceOf(owner)).toBe('10.00')
  })

  it('does not deadlock or lose money with expenses added at the same time', async () => {
    const owner = await newOwner('10000.00')
    const fortnight = await as(owner, () =>
      fortnights.resolveOrCreateFortnight({ ownerType: 'user', ownerId: owner.userId, year: 2026, month: 11, period: 'FIRST' }),
    )
    const csv = [HEADER, ...Array.from({ length: 20 }, (_, i) => `2026-11-03,m${i},1.10,Despensa,expense`)].join('\n')
    await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        i % 4 === 0
          ? runImport(owner, csv)
          : as(owner, () =>
              expenseService.createExpense({
                fortnightId: fortnight.id,
                categoryId: null,
                description: `otro ${i}`,
                amount: 2.05,
                isPaid: true,
                paymentDate: '2026-11-03',
                walletId: owner.walletId,
              }),
            ),
      ),
    )
    // 6 files of 20 rows at 1.10 and 18 expenses of 2.05.
    expect(await balanceOf(owner)).toBe('9831.10')
  })
})
