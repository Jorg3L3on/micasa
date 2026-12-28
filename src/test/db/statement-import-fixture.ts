import type { StatementImportProvider } from '@/generated/prisma/client'
import { coerceToCalendarDayStart } from '@/lib/calendar-dates'
import { roundMoney } from '@/lib/finance/credit-card-msi-period-due'
import { applyWalletAmountDelta, getPaidExpenseWalletDelta } from '@/lib/finance/wallet-accounting'
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar'
import { resolveOrCreateFortnight } from '@/lib/fortnights'
import prisma from '@/lib/prisma'

export type StatementLine = {
  /** YYYY-MM-DD */
  day: string
  text: string
  amount: number
  kind?: 'charge' | 'payment'
}

/**
 * Writes the rows a statement import left behind. The app can no longer import,
 * but those rows are still in the database and must read and undo the same.
 * Run it inside an audit actor scope. Returns the id of the import.
 */
export const writeStatementImport = async (input: {
  userId: number
  cardId: number
  lines: StatementLine[]
  /** The debt the bank printed: the import replaced the card's debt with it. */
  total?: number
  /** False: recorded as a log, without moving the debt. */
  adjustDebt?: boolean
  provider?: StatementImportProvider
}): Promise<number> => {
  const { userId, cardId, lines, total, adjustDebt = true, provider = 'CA_DEPARTAMENTAL' } = input
  const owner = { user_id: userId, house_id: null }
  const category =
    (await prisma.category.findFirst({ where: owner })) ??
    (await prisma.category.create({ data: { name: 'Importación', ...owner } }))

  return prisma.$transaction(async (tx) => {
    const card = await tx.wallet.findUniqueOrThrow({ where: { id: cardId } })
    const { id } = await tx.creditCardStatementImport.create({
      data: {
        provider,
        wallet_id: cardId,
        ...owner,
        created_by_user_id: userId,
        period_start: new Date('2026-02-11T18:00:00Z'),
        period_end: new Date('2026-03-10T18:00:00Z'),
        total_due: total ?? null,
        parse_warnings: [],
      },
    })

    /** What deleting the imported rows would take off the debt. */
    let rowsDelta = 0
    for (const { day, text, amount, kind = 'charge' } of lines) {
      if (kind === 'payment') {
        // Not linked to the import.
        await tx.creditCardPayment.create({
          data: {
            amount,
            paid_at: coerceToCalendarDayStart(day),
            note: text,
            credit_card_wallet_id: cardId,
            adjusts_debt: adjustDebt,
            ...owner,
          },
        })
        if (adjustDebt) rowsDelta -= amount
        continue
      }
      const fortnight = await resolveOrCreateFortnight({
        ownerType: 'user',
        ownerId: userId,
        ...getCalendarFortnightRefForYmd(day),
        tx,
      })
      await tx.expense.create({
        data: {
          fortnight_id: fortnight.id,
          wallet_id: cardId,
          category_id: category.id,
          description: text,
          amount,
          is_paid: true,
          wallet_debited: adjustDebt,
          payment_date: coerceToCalendarDayStart(day),
          statement_import_id: id,
          ...owner,
        },
      })
      if (adjustDebt) rowsDelta += getPaidExpenseWalletDelta(card.type, amount)
    }

    const synced = adjustDebt && total != null
    const debtChange = synced ? total - Number(card.amount) : rowsDelta
    if (synced) await tx.wallet.update({ where: { id: cardId }, data: { amount: total } })
    else if (rowsDelta !== 0) await applyWalletAmountDelta(tx, cardId, rowsDelta)
    await tx.creditCardStatementImport.update({
      where: { id },
      data: { debt_adjustment: roundMoney(debtChange - rowsDelta), debt_synced: synced },
    })
    return id
  })
}
