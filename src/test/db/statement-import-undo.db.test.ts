import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OwnerFilter } from '@/lib/server/get-owner-context'
import { DB_URL, closeTestPool } from './db-test-utils'
import type { StatementLine } from './statement-import-fixture'

const MARCH: StatementLine[] = [
  { day: '2026-02-20', text: 'COMPRA ROPA', amount: 1200.1 },
  { day: '2026-02-21', text: 'COMPRA CAFE', amount: 8.2 },
]
const WITH_PAYMENT: StatementLine[] = [
  ...MARCH,
  { day: '2026-02-25', text: 'PAGO RECIBIDO', amount: 100, kind: 'payment' },
]
const APRIL: StatementLine[] = [{ day: '2026-03-02', text: 'COMPRA ZAPATOS', amount: 500 }]

describe.skipIf(!DB_URL)('undoing a statement import puts the debt back (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let fixture: typeof import('./statement-import-fixture')
  let expenses: typeof import('@/lib/finance/expense.service')
  let rollback: typeof import('@/lib/server/credit-card-statement/rollback-statement-import.service')

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test' }, fn)

  /** A card that owes 600.00. */
  const newCard = () =>
    asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Deshace', email: `undo-${randomUUID()}@example.test`, password: 'x' },
      })
      const card = await prisma.wallet.create({
        data: { name: 'C&A', type: 'CREDIT_CARD', amount: 600, credit_limit: 90000, cutoff_day: 10, due_day: 3, user_id: user.id },
      })
      return { userId: user.id, cardId: card.id }
    })
  type Card = Awaited<ReturnType<typeof newCard>>

  /** `total` is the debt the bank prints; without it the import could not sync the card. */
  const writeImport = (card: Card, lines: StatementLine[], total?: number, adjustDebt = true) =>
    asSystem(() => fixture.writeStatementImport({ ...card, lines, total, adjustDebt }))
  const undo = ({ userId, cardId }: Card, importId: number) =>
    asSystem(() =>
      rollback.rollbackCreditCardStatementImport({
        creditCardWalletId: cardId,
        importId,
        ownerFilter: { user_id: userId, house_id: null },
      }),
    )
  const debt = async ({ cardId }: Card) =>
    (await prisma.wallet.findUniqueOrThrow({ where: { id: cardId } })).amount.toFixed(2)

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    fixture = await import('./statement-import-fixture')
    expenses = await import('@/lib/finance/expense.service')
    rollback = await import('@/lib/server/credit-card-statement/rollback-statement-import.service')
  })
  afterAll(closeTestPool)

  it('restores the debt the statement total replaced', async () => {
    const card = await newCard()
    const id = await writeImport(card, MARCH, 1208.3)
    expect(await debt(card)).toBe('1208.30')
    await undo(card, id)
    expect(await debt(card)).toBe('600.00')
  })

  it('restores the debt when the statement prints no total', async () => {
    const card = await newCard()
    const id = await writeImport(card, MARCH)
    expect(await debt(card)).toBe('1808.30')
    await undo(card, id)
    expect(await debt(card)).toBe('600.00')
  })

  it('leaves the debt alone when the import did not adjust it', async () => {
    const card = await newCard()
    const id = await writeImport(card, WITH_PAYMENT, 1208.3, false)
    expect(await debt(card)).toBe('600.00')
    await undo(card, id)
    expect(await debt(card)).toBe('600.00')
  })

  describe('a purchase of an import that did not adjust the debt, changed by hand before the undo', () => {
    const changes = {
      deleted: (id: number, ownerFilter: OwnerFilter) => expenses.deleteExpense({ id, ownerFilter }),
      'marked unpaid': (id: number, ownerFilter: OwnerFilter) =>
        expenses.toggleExpensePaid({ id, paid: false, ownerFilter }),
      'lowered to 1000.00': (id: number, ownerFilter: OwnerFilter) =>
        expenses.updateExpense({ id, amount: 1000, ownerFilter }),
    }
    it.each(Object.entries(changes))('%s: the debt never moves', async (_label, change) => {
      const card = await newCard()
      const id = await writeImport(card, MARCH, 1208.3, false)
      const clothes = await prisma.expense.findFirstOrThrow({ where: { statement_import_id: id, amount: '1200.10' } })
      await asSystem<unknown>(() => change(clothes.id, { user_id: card.userId, house_id: null }))
      expect(await debt(card)).toBe('600.00')
      await undo(card, id)
      expect(await debt(card)).toBe('600.00')
    })

    it('paid again with discount: the undo takes back only that purchase', async () => {
      const card = await newCard()
      const ownerFilter = { user_id: card.userId, house_id: null }
      const id = await writeImport(card, MARCH, 1208.3, false)
      const clothes = await prisma.expense.findFirstOrThrow({ where: { statement_import_id: id, amount: '1200.10' } })
      await asSystem(() => expenses.toggleExpensePaid({ id: clothes.id, paid: false, ownerFilter }))
      await asSystem(() => expenses.toggleExpensePaid({ id: clothes.id, paid: true, ownerFilter }))
      expect(await debt(card)).toBe('1800.10')
      await undo(card, id)
      expect(await debt(card)).toBe('600.00')
    })
  })

  // Before `wallet_debited` those rows counted as discounted and the adjustment cancelled them.
  it('leaves the debt alone when undoing an unadjusted import made before wallet_debited', async () => {
    const card = await newCard()
    const id = await writeImport(card, MARCH, 1208.3, false)
    await asSystem(async () => {
      await prisma.expense.updateMany({ where: { statement_import_id: id }, data: { wallet_debited: true } })
      await prisma.creditCardStatementImport.update({ where: { id }, data: { debt_adjustment: -1208.3 } })
    })
    await undo(card, id)
    expect(await debt(card)).toBe('600.00')
  })

  it('keeps counting what happened between the import and the undo', async () => {
    const card = await newCard()
    const id = await writeImport(card, MARCH, 1208.3)
    await asSystem(() => prisma.wallet.update({ where: { id: card.cardId }, data: { amount: { increment: 50 } } }))
    await undo(card, id)
    expect(await debt(card)).toBe('650.00')
  })

  it('does not subtract twice a purchase deleted by hand before the undo', async () => {
    const card = await newCard()
    const id = await writeImport(card, MARCH, 1208.3)
    const { deleteExpense } = await import('@/lib/finance/expense.service')
    const coffee = await prisma.expense.findFirstOrThrow({ where: { statement_import_id: id, amount: '8.20' } })
    await asSystem(() => deleteExpense({ id: coffee.id, ownerFilter: { user_id: card.userId, house_id: null } }))
    expect(await debt(card)).toBe('1200.10')
    await undo(card, id)
    expect(await debt(card)).toBe('600.00')
  })

  it('payments stay on the card after the undo and keep lowering the debt', async () => {
    const card = await newCard()
    const id = await writeImport(card, WITH_PAYMENT, 1208.3)
    await undo(card, id)
    expect(await prisma.creditCardPayment.count({ where: { credit_card_wallet_id: card.cardId } })).toBe(1)
    expect(await debt(card)).toBe('500.00')
  })

  it('two imports can be undone in either order', async () => {
    for (const order of ['newest first', 'oldest first'] as const) {
      const card = await newCard()
      const march = await writeImport(card, MARCH, 1208.3)
      const april = await writeImport(card, APRIL, 1500)
      if (order === 'newest first') {
        await undo(card, april)
        expect(await debt(card), order).toBe('1208.30')
        await undo(card, march)
      } else {
        // The newer statement said what is owed: undoing an older one cannot change that.
        await undo(card, march)
        expect(await debt(card), order).toBe('1500.00')
        await undo(card, april)
      }
      expect(await debt(card), order).toBe('600.00')
    }
  })

  it('an import made before the debt was recorded only subtracts its purchases', async () => {
    const card = await newCard()
    const id = await writeImport(card, MARCH, 1208.3)
    await asSystem(() =>
      prisma.creditCardStatementImport.update({
        where: { id },
        data: { debt_adjustment: null, debt_synced: false },
      }),
    )
    await undo(card, id)
    expect(await debt(card)).toBe('0.00')
  })
})
