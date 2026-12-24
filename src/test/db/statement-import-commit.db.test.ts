import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StatementImportCommitOptions } from '@/lib/server/credit-card-statement/statement-import.service'
import { DB_URL, closeTestPool } from './db-test-utils'

// Only the PDF text layer is replaced: the "file" is the statement text itself,
// so the real parsers and the real commit run.
const asText = async (buffer: Buffer) => buffer.toString('utf8')
vi.mock('@/lib/server/credit-card-statement/parse-ca-departamental-statement', async (original) => ({
  ...(await original<object>()),
  extractCaDepartamentalStatementText: asText,
}))
vi.mock('@/lib/server/credit-card-statement/parse-ca-efectivo-statement', async (original) => ({
  ...(await original<object>()),
  extractCaEfectivoStatementText: asText,
}))

type Line = { day: string; text: string; amount: string; installment?: string }

const statement = (title: string, lines: Line[]) =>
  [
    title,
    'Fecha de Corte: 10/MAR/26',
    'Fecha Límite de Pago: 03/ABR/26',
    'PERÍODO: 11/FEB/26 - 10/MAR/26',
    'TARJETA TITULAR NO. 1234567890123456',
    ...lines.flatMap((l) => [`${l.day} ${l.text} $ ${l.amount}`, ...(l.installment ? [l.installment] : [])]),
    'TOTAL:',
  ].join('\n')

/** Charges (COMPRA) and payments (PAGO). */
const departamental = (lines: Line[]) => statement('TARJETA C&A BRADESCARD', lines)
/** Charges, or MSI rows when the line carries an unfinished installment. */
const efectivo = (lines: Line[]) => statement('PRÉSTAMO PERSONAL C&A BRADESCARD', lines)

describe.skipIf(!DB_URL)('statement import commit (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let service: typeof import('@/lib/server/credit-card-statement/statement-import.service')

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, fn)

  const newCard = () =>
    asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Importa', email: `import-${randomUUID()}@example.test`, password: 'x' },
      })
      const card = await prisma.wallet.create({
        data: { name: 'C&A', type: 'CREDIT_CARD', amount: 1000, credit_limit: 90000, cutoff_day: 10, due_day: 3, user_id: user.id },
      })
      return { userId: user.id, cardId: card.id }
    })
  type Card = Awaited<ReturnType<typeof newCard>>

  const importText = (
    { userId, cardId }: Card,
    provider: 'CA_DEPARTAMENTAL' | 'CA_EFECTIVO',
    text: string,
    options: { skipDuplicates?: boolean; commitOptions?: StatementImportCommitOptions } = {},
  ) =>
    audit.runWithAuditActor({ source: 'WEB', userId, actorName: 'Importa', sessionId: randomUUID() }, () =>
      service.importStatementPdf(provider, {
        buffer: Buffer.from(text),
        fileName: 'estado.pdf',
        mimeType: 'application/pdf',
        storeFile: false,
        creditCardWalletId: cardId,
        ownerType: 'user',
        ownerId: userId,
        ownerFilter: { user_id: userId, house_id: null },
        categoryId: null,
        skipDuplicates: options.skipDuplicates ?? true,
        createdByUserId: userId,
        commitOptions: options.commitOptions,
      }),
    )

  const amounts = async ({ cardId }: Card) => {
    const [charges, payments, scheduled, wallet] = await Promise.all([
      prisma.expense.findMany({ where: { wallet_id: cardId }, orderBy: { id: 'asc' } }),
      prisma.creditCardPayment.findMany({ where: { credit_card_wallet_id: cardId }, orderBy: { id: 'asc' } }),
      prisma.creditCardScheduledPayment.findMany({ where: { credit_card_wallet_id: cardId }, orderBy: { id: 'asc' } }),
      prisma.wallet.findUniqueOrThrow({ where: { id: cardId } }),
    ])
    const text = (rows: Array<{ amount: { toFixed: (n: number) => string } }>) => rows.map((r) => r.amount.toFixed(2))
    return {
      charges: text(charges),
      payments: text(payments),
      scheduled: text(scheduled),
      debt: wallet.amount.toFixed(2),
    }
  }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    service = await import('@/lib/server/credit-card-statement/statement-import.service')
  })

  afterAll(async () => {
    await closeTestPool()
  })

  // Prisma sends 87.18 as 87.18000000000001 and 0.07 as 0.07000000000000001.
  it('re-importing the same file skips amounts a JS float cannot carry exactly', async () => {
    const card = await newCard()
    const purchases = departamental([
      { day: '15/02', text: 'COMPRA DEMO UNO', amount: '87.18' },
      { day: '16/02', text: 'COMPRA DEMO DOS', amount: '0.07' },
      { day: '17/02', text: 'PAGO DEMO', amount: '91.10' },
    ])
    const installments = efectivo([
      { day: '15/02', text: 'DISPOSICION EFTVO DEMO', amount: '83.26', installment: '02/06' },
    ])
    await importText(card, 'CA_DEPARTAMENTAL', purchases)
    await importText(card, 'CA_EFECTIVO', installments)
    const first = await amounts(card)
    expect(first).toEqual({
      charges: ['87.18', '0.07'],
      payments: ['91.10'],
      scheduled: ['83.26'],
      debt: '996.15',
    })

    const again = await importText(card, 'CA_DEPARTAMENTAL', purchases)
    const againInstallments = await importText(card, 'CA_EFECTIVO', installments)
    expect(again).toMatchObject({ expensesCreated: 0, paymentsCreated: 0, duplicatesSkipped: 3 })
    expect(againInstallments).toMatchObject({ scheduledCreated: 0, duplicatesSkipped: 1 })
    expect(await amounts(card)).toEqual(first)
  })
})
