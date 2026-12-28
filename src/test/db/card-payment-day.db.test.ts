import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DB_URL, closeTestPool } from './db-test-utils'

// Only the PDF text layer is replaced: the real parser and import run.
vi.mock('@/lib/server/credit-card-statement/parse-ca-departamental-statement', async (original) => ({
  ...(await original<object>()),
  extractCaDepartamentalStatementText: async (buffer: Buffer) => buffer.toString('utf8'),
}))

const STATEMENT = [
  'TARJETA C&A BRADESCARD',
  'Fecha de Corte: 10/MAR/26',
  'Fecha Límite de Pago: 03/ABR/26',
  'PERÍODO: 11/FEB/26 - 10/MAR/26',
  'TARJETA TITULAR NO. 1234567890123456',
  '20/02 COMPRA ROPA $ 1,200.10',
  '01/03 PAGO RECIBIDO $ 100.00',
  'TOTAL:',
].join('\n')

/**
 * An import stores a payment at 00:00 of its day and a payment made by hand at
 * 06:00. Both must show the day they were made: the 1st, not the last day of the
 * month before.
 */
describe.skipIf(!DB_URL)('the day of a card payment (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let cards: typeof import('@/lib/finance/credit-card.service')
  let owner: { user_id: number; house_id: null }
  let cardId: number

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    cards = await import('@/lib/finance/credit-card.service')
    const { runWithAuditActor } = await import('@/lib/server/audit/audit-context')
    const { importStatementPdf } = await import(
      '@/lib/server/credit-card-statement/statement-import.service'
    )
    const { startOfCalendarDay } = await import('@/lib/calendar-dates')

    await runWithAuditActor({ source: 'SYSTEM', label: 'test' }, async () => {
      const user = await prisma.user.create({
        data: { name: 'Pagos', email: `pay-day-${randomUUID()}@example.test`, password: 'x' },
      })
      owner = { user_id: user.id, house_id: null }
      cardId = (
        await prisma.wallet.create({
          data: { name: 'C&A', type: 'CREDIT_CARD', amount: 600, credit_limit: 90000, cutoff_day: 10, due_day: 3, user_id: user.id },
        })
      ).id
      await importStatementPdf('CA_DEPARTAMENTAL', {
        buffer: Buffer.from(STATEMENT),
        fileName: 'estado.pdf',
        mimeType: 'application/pdf',
        storeFile: false,
        creditCardWalletId: cardId,
        ownerType: 'user',
        ownerId: user.id,
        ownerFilter: owner,
        categoryId: null,
        skipDuplicates: false,
        createdByUserId: user.id,
      })
      await cards.createCreditCardPayment(cardId, owner, {
        mode: 'external',
        amount: 50,
        paid_at: '2026-03-01',
      })
      // What the import writes for an MSI line due on the 1st.
      await prisma.creditCardScheduledPayment.create({
        data: { credit_card_wallet_id: cardId, user_id: user.id, amount: 75, due_date: startOfCalendarDay('2026-03-01') },
      })
    })
  })
  afterAll(closeTestPool)

  const both = [
    ['2026-03-01', 50],
    ['2026-03-01', 100],
  ]
  const dayAndAmount = <T extends { amount: number }>(rows: T[], day: (row: T) => string) =>
    rows.map((row) => [day(row), row.amount]).sort((a, b) => Number(a[1]) - Number(b[1]))

  it('shows it in the payment history of the card', async () => {
    const rows = await cards.listCreditCardPaymentsByOwner(cardId, owner)
    expect(dayAndAmount(rows, (row) => row.paid_at)).toEqual(both)
  })

  it('shows it in the statement of the card', async () => {
    const { getCreditCardStatementByOwner } = await import('@/lib/finance/credit-card-statement.service')
    const statement = await getCreditCardStatementByOwner(cardId, owner, new Date('2026-03-12T12:00:00Z'))
    expect(dayAndAmount(statement!.payment_history, (row) => row.paid_at)).toEqual(both)
  })

  it('shows it in the wallet movements of that day only', async () => {
    const { listWalletMovements } = await import('@/lib/finance/wallet-movements')
    const payments = async (from: string, to: string) =>
      dayAndAmount(
        (await listWalletMovements(cardId, owner, from, to)).filter((row) => row.kind === 'card_payment'),
        (row) => row.date,
      )
    expect(await payments('2026-03-01', '2026-03-01')).toEqual(both)
    expect(await payments('2026-02-01', '2026-02-28')).toEqual([])
    expect(await payments('2026-03-02', '2026-03-31')).toEqual([])
  })

  it('shows it in the planning list', async () => {
    const planning = await import('@/lib/finance/planning-credit-card-payments')
    const day = new Date('2026-03-01T12:00:00Z')
    const range = planning.unionPaidAtRangeFromFortnights([{ start_date: day, end_date: day }])
    const rows = (await planning.listCreditCardPaymentsForPlanning(owner, range)).map(
      planning.mapCreditCardPaymentToTransactionRow,
    )
    expect(dayAndAmount(rows, (row) => row.date)).toEqual(both)
  })

  it('adds it to the month it was made in, not the one before', async () => {
    const { loadHistoricalOutstandingByMonth } = await import(
      '@/lib/finance/liquidity-outstanding-debt.service'
    )
    const months = await loadHistoricalOutstandingByMonth(owner, ['2026-02', '2026-03'], '2026-05-15')
    expect(months.get('2026-02')?.payments_due_total).toBe(0)
    expect(months.get('2026-03')?.payments_due_total).toBe(150)
    const marchOnly = await loadHistoricalOutstandingByMonth(owner, ['2026-03'], '2026-05-15')
    expect(marchOnly.get('2026-03')?.payments_due_total).toBe(150)
  })

  it('shows an imported cuota on its own day and quincena', async () => {
    const scheduled = await import('@/lib/finance/credit-card-scheduled-payment.service')
    expect((await scheduled.listScheduledPaymentsForCard(cardId, owner)).map((row) => row.dueDate)).toEqual(['2026-03-01'])
    const march = await scheduled.listScheduledPaymentsForPlannerMonth(owner, 2026, 3)
    expect(march.first.map((row) => row.dueDate)).toEqual(['2026-03-01'])
  })
})
