import { Prisma } from '@/generated/prisma/client';
import {
  coerceToCalendarDayStart,
  isValidCalendarDateString,
  parseCalendarDate,
} from '@/lib/calendar-dates';
import { getCanonicalFortnightBounds } from '@/lib/finance/budget-period-windows';
import { DomainError } from '@/lib/finance/domain-error';
import {
  parseWalletImportCsv,
  type WalletImportCsvIssue,
  type WalletImportCsvRow,
} from '@/lib/finance/parse-wallet-import-csv';
import {
  applyWalletAmountDelta,
  assertPaidChargeAllowedForWallet,
  ensureFundingWalletType,
} from '@/lib/finance/wallet-accounting';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import prisma from '@/lib/prisma';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type { WalletImportResult } from '@/types/wallet-movements';

type ImportWalletMovementsInput = {
  walletId: number;
  ownerType: 'user' | 'house';
  ownerId: number;
  ownerFilter: OwnerFilter;
  csv: string;
};

type Fortnight = Awaited<ReturnType<typeof resolveOrCreateFortnight>>;
type FortnightRef = ReturnType<typeof getCalendarFortnightRefForYmd>;

const IMPORT_TRANSACTION_OPTIONS = { timeout: 30_000 };

/** Largest value of the Decimal(10, 2) money columns. */
const MAX_MONEY = new Prisma.Decimal('99999999.99');

/** Rounds like Postgres does when it stores into a Decimal(10, 2) column. */
const toMoney = (value: number | Prisma.Decimal) =>
  new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Error al importar';

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const fortnightKey = ({ year, month, period }: FortnightRef) =>
  `${year}-${month}-${period}`;

/**
 * Resolves each fortnight the file needs once. Runs before the import
 * transaction: creating them while holding the wallet lock could deadlock with
 * a request that holds a new fortnight and waits for the wallet.
 * A row whose month does not exist gets an issue instead of a fortnight.
 */
async function resolveFortnights(
  rows: WalletImportCsvRow[],
  owner: Pick<ImportWalletMovementsInput, 'ownerType' | 'ownerId'>,
) {
  const fortnights = new Map<string, Fortnight | { issue: string }>();
  for (const row of rows) {
    const ref = getCalendarFortnightRefForYmd(row.date);
    const key = fortnightKey(ref);
    if (fortnights.has(key)) continue;

    try {
      getCanonicalFortnightBounds(ref.year, ref.month, ref.period);
    } catch (error) {
      fortnights.set(key, { issue: errorMessage(error) });
      continue;
    }

    const resolve = () => resolveOrCreateFortnight({ ...owner, ...ref });
    fortnights.set(
      key,
      await resolve().catch((error: unknown) => {
        // Another request created it between the lookup and the insert.
        if (isUniqueViolation(error)) return resolve();
        throw error;
      }),
    );
  }
  return fortnights;
}

/**
 * Imports a CSV of paid expenses and received incomes into a funding wallet.
 * Rows are checked in file order against the running balance: a bad row is
 * reported and skipped, but the accepted rows are saved together or not at all.
 */
export async function importWalletMovements({
  walletId,
  ownerType,
  ownerId,
  ownerFilter,
  csv,
}: ImportWalletMovementsInput): Promise<WalletImportResult> {
  const { rows, issues: parseIssues } = parseWalletImportCsv(csv);
  if (rows.length === 0) {
    return { imported: 0, skipped: parseIssues.length, errors: parseIssues };
  }

  const fortnights = await resolveFortnights(rows, { ownerType, ownerId });

  return prisma.$transaction(async (tx) => {
    const categories = await tx.category.findMany({
      where: { ...ownerFilter },
      select: { id: true, name: true },
    });
    const categoryByName = new Map(
      categories.map((category) => [category.name.toLowerCase(), category.id]),
    );

    // The lock an UPDATE takes: other balance changes wait, but inserts that
    // only reference the wallet do not (FOR UPDATE would block those too).
    await tx.$queryRaw`SELECT id FROM "Wallet" WHERE id = ${walletId} FOR NO KEY UPDATE`;
    const wallet = await tx.wallet.findFirst({
      where: { id: walletId, ...ownerFilter },
      select: {
        type: true,
        amount: true,
        credit_limit: true,
        temporary_credit_limit: true,
      },
    });
    if (!wallet) throw new DomainError('WALLET_NOT_FOUND', 'Wallet not found');
    ensureFundingWalletType(wallet);

    const startBalance = toMoney(wallet.amount);
    let balance = startBalance;
    const expenses: Prisma.ExpenseCreateManyInput[] = [];
    const incomes: Prisma.IncomeCreateManyInput[] = [];
    const issues: WalletImportCsvIssue[] = [...parseIssues];
    const now = Date.now();

    rows.forEach((row, index) => {
      const reject = (message: string) => issues.push({ line: row.line, message });

      const fortnight = fortnights.get(
        fortnightKey(getCalendarFortnightRefForYmd(row.date)),
      )!;
      if ('issue' in fortnight) return reject(fortnight.issue);

      const amount = toMoney(row.amount);
      const shared = {
        fortnight_id: fortnight.id,
        wallet_id: walletId,
        amount,
        user_id: fortnight.user_id,
        house_id: fortnight.house_id,
        // One transaction has a single now(): 1 ms steps keep the file order in
        // the lists that sort by created_at.
        created_at: new Date(now - (rows.length - 1 - index)),
      };

      if (row.type === 'expense') {
        const categoryId = categoryByName.get(row.category.toLowerCase());
        if (categoryId == null) {
          return reject(`Categoría "${row.category}" no encontrada`);
        }
        try {
          assertPaidChargeAllowedForWallet({ ...wallet, amount: balance }, row.amount);
        } catch (error) {
          return reject(errorMessage(error));
        }
        // Postgres text cannot hold NUL; it would fail the whole file.
        if (row.description.includes('\0')) return reject('Descripción inválida');

        const validDay = isValidCalendarDateString(row.date);
        expenses.push({
          ...shared,
          category_id: categoryId,
          description: row.description,
          is_paid: true,
          payment_date: validDay ? coerceToCalendarDayStart(row.date) : null,
          due_day: validDay ? Number(row.date.slice(8, 10)) : null,
        });
        balance = balance.minus(amount);
        return;
      }

      let receivedAt: Date;
      try {
        receivedAt = parseCalendarDate(row.date);
      } catch (error) {
        return reject(errorMessage(error));
      }
      if (row.description.includes('\0')) return reject('Descripción inválida');
      if (amount.gt(MAX_MONEY) || balance.plus(amount).gt(MAX_MONEY)) {
        return reject('El monto supera el máximo permitido');
      }
      incomes.push({ ...shared, source: row.description, received_at: receivedAt });
      balance = balance.plus(amount);
    });

    if (expenses.length > 0) await tx.expense.createMany({ data: expenses });
    if (incomes.length > 0) await tx.income.createMany({ data: incomes });
    await applyWalletAmountDelta(
      tx,
      walletId,
      balance.minus(startBalance).toNumber(),
    );

    return {
      imported: expenses.length + incomes.length,
      skipped: issues.length,
      errors: issues,
    };
  }, IMPORT_TRANSACTION_OPTIONS);
}
