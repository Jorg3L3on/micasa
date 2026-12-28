import { Prisma } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import { EXPENSE_EFFECTIVE_AT_SQL } from '@/lib/finance/expense-effective-date';
import { INCOME_KNOWN_PLANNED_SQL } from '@/lib/finance/income-planned-sql';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type {
  TransactionsPageQuery,
  TransactionsScope,
} from '@/schemas/transactions-page.schema';
import {
  TRANSACTIONS_CHUNK_SIZE,
  TRANSACTIONS_WHOLE_MAX,
  type TransactionFilterOptions,
  type TransactionsFirstPage,
  type TransactionsPage,
} from '@/types/transactions-page';

/**
 * Paged history for /transactions. Returns the same rows, in the same order, as
 * `listPlanningTransactions({ isPaid: true, excludeCreditInstallment: false })`,
 * but Postgres merges, filters, sorts and cuts, and incomes follow `incomeWhere`:
 * a planned one is left out until it is received. Raw SQL skips the Prisma date
 * extension, which does not change any column read here on the read path.
 */

const ownerSql = (alias: string, owner: OwnerFilter) => {
  const table = Prisma.raw(alias);
  return owner.house_id != null
    ? Prisma.sql`${table}.house_id = ${owner.house_id} AND ${table}.user_id IS NULL`
    : Prisma.sql`${table}.user_id = ${owner.user_id} AND ${table}.house_id IS NULL`;
};

/** `AND x.fortnight_id IN (...)` when the URL narrows the period, else nothing. */
const fortnightSql = (alias: string, owner: OwnerFilter, scope: TransactionsScope) => {
  const parts: Prisma.Sql[] = [];
  if (scope.month !== undefined) parts.push(Prisma.sql`f.month = ${scope.month}`);
  if (scope.year !== undefined) parts.push(Prisma.sql`f.year = ${scope.year}`);
  if (scope.period) parts.push(Prisma.sql`f.period = ${scope.period}::"FortnightPeriod"`);
  if (parts.length === 0) return Prisma.empty;
  return Prisma.sql`AND ${Prisma.raw(alias)}.fortnight_id IN (
    SELECT f.id FROM "Fortnight" f WHERE ${ownerSql('f', owner)} AND ${Prisma.join(parts, ' AND ')})`;
};

const expenseWhere = (owner: OwnerFilter, scope: TransactionsScope) =>
  Prisma.sql`${ownerSql('e', owner)} AND e.is_paid ${fortnightSql('e', owner, scope)}`;

/**
 * Received incomes. A credited one shows whatever its date (Recibir quincena can run
 * before payday) and even without a source; the rest show from their date on, unless
 * they are known to be planned.
 */
const incomeWhere = (owner: OwnerFilter, scope: TransactionsScope) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Prisma.sql`${ownerSql('i', owner)} AND i.source IS DISTINCT FROM '__OVERRIDE__'
    AND (i.wallet_credited
         OR (i.source IS NOT NULL AND i.received_at <= ${today}::timestamp AND NOT ${INCOME_KNOWN_PLANNED_SQL}))
    ${fortnightSql('i', owner, scope)}`;
};

/** `formatCalendarDate` in SQL: the stored value is a UTC instant, shown in Mexico City. */
const calendarDaySql = (column: Prisma.Sql) =>
  Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE 'America/Mexico_City')::date`;

/** A scheduled income may have no source: it goes by the name of its template. */
const INCOME_NAME = Prisma.sql`coalesce(i.source,
  (SELECT n.name FROM "IncomeTemplate" n WHERE n.id = i.income_template_id), 'Ingreso')`;

/** An income received from a template without its own category shows the template's. */
const INCOME_CATEGORY_ID = Prisma.sql`coalesce(i.category_id,
  (SELECT n.category_id FROM "IncomeTemplate" n WHERE n.id = i.income_template_id))`;

const EXPENSE_METHOD = Prisma.sql`coalesce(nullif(ew.name, ''), 'Efectivo')`;
const INCOME_METHOD = Prisma.sql`coalesce(iw.name, tw.name, 'Sin billetera')`;
const EXPENSE_METHOD_JOIN = Prisma.sql`LEFT JOIN "Wallet" ew ON ew.id = e.wallet_id`;
const INCOME_METHOD_JOIN = Prisma.sql`LEFT JOIN "Wallet" iw ON iw.id = i.wallet_id
  LEFT JOIN "IncomeTemplate" it ON it.id = i.income_template_id
  LEFT JOIN "Wallet" tw ON tw.id = it.wallet_id`;

/** `lower()` only folds ASCII when the database locale is C, so fold Latin-1 here. */
const LATIN_UPPER = 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞ';
const foldSql = (column: Prisma.Sql) =>
  Prisma.sql`translate(lower(${column}), ${LATIN_UPPER}, ${LATIN_UPPER.toLowerCase()})`;

const ASCII_ONLY = /^[\x20-\x7e]*$/;

/** `description.toLowerCase().includes(needle)`. `needle` is already lower case. */
const containsSql = (column: Prisma.Sql, needle: string) => {
  const pattern = `%${needle.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  // Plain ASCII never matches an accented letter, so it skips the slower fold.
  const text = ASCII_ONLY.test(needle) ? Prisma.sql`lower(${column})` : foldSql(column);
  return Prisma.sql`${text} LIKE ${pattern}`;
};

const NUMBER_START = '\u0001';
const NUMBER_END = '\u0002';
const NUMBER_WIDTH = 24;

/**
 * Text key that sorts like TanStack's `alphanumeric` (what the table used when it
 * sorted in memory): ignores case, compares digit runs as numbers ("9" < "10"),
 * and puts text that starts with a digit after text that does not. Each digit run
 * is padded with zeros and then cut to its last `NUMBER_WIDTH` digits.
 */
const naturalKeySql = (column: Prisma.Sql) => {
  const pad = `${NUMBER_START}${'0'.repeat(NUMBER_WIDTH)}\\1${NUMBER_END}`;
  const cut = `[0-9]*([0-9]{${NUMBER_WIDTH}})${NUMBER_END}`;
  return Prisma.sql`CASE WHEN ${column} = '' THEN '' WHEN ${column} ~ '^[0-9]' THEN '1' ELSE '0' END
    || regexp_replace(regexp_replace(${foldSql(column)}, '([0-9]+)', ${pad}, 'g'), ${cut}, '\\1', 'g')`;
};

const sortKeySql = (
  sort: TransactionsPageQuery['sort'],
  description: Prisma.Sql,
  amount: Prisma.Sql,
) => {
  if (sort === 'description') return naturalKeySql(description);
  if (sort === 'amount') return amount;
  return Prisma.sql`NULL::text`;
};

/** Newest day first; inside a day, expenses before incomes, then newest, then id. */
const DEFAULT_ORDER = Prisma.sql`tx_day DESC, tx_kind, tx_at DESC, tx_id DESC`;

const orderSql = ({ sort, dir }: TransactionsPageQuery) => {
  const direction = dir === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  if (sort === 'date') {
    return Prisma.sql`tx_day ${direction}, tx_kind, tx_at DESC, tx_id DESC`;
  }
  if (sort === 'description') {
    return Prisma.sql`tx_key COLLATE "C" ${direction}, ${DEFAULT_ORDER}`;
  }
  if (sort === 'amount') return Prisma.sql`tx_key ${direction}, ${DEFAULT_ORDER}`;
  return DEFAULT_ORDER;
};

/** One SELECT per source with the ids and sort columns of every matching row. */
const matchingRowsSql = (owner: OwnerFilter, query: TransactionsPageQuery) => {
  const needle = query.q?.trim().toLowerCase();
  const sources: Prisma.Sql[] = [];

  if (query.type !== 'income') {
    const joins: Prisma.Sql[] = [];
    const filters = [expenseWhere(owner, query)];
    if (needle) filters.push(containsSql(Prisma.sql`e.description`, needle));
    if (query.category) {
      joins.push(Prisma.sql`JOIN "Category" c ON c.id = e.category_id`);
      filters.push(Prisma.sql`c.name = ${query.category}`);
    }
    if (query.paymentMethod) {
      joins.push(EXPENSE_METHOD_JOIN);
      filters.push(Prisma.sql`${EXPENSE_METHOD} = ${query.paymentMethod}`);
    }
    sources.push(Prisma.sql`
      SELECT 0 AS tx_kind, e.id AS tx_id, ${calendarDaySql(EXPENSE_EFFECTIVE_AT_SQL)} AS tx_day, e.created_at AS tx_at,
             ${sortKeySql(query.sort, Prisma.sql`e.description`, Prisma.sql`e.amount`)} AS tx_key
        FROM "Expense" e ${joins.length > 0 ? Prisma.join(joins, ' ') : Prisma.empty}
       WHERE ${Prisma.join(filters, ' AND ')}`);
  }

  if (query.type !== 'expense') {
    const joins: Prisma.Sql[] = [];
    const filters = [incomeWhere(owner, query)];
    if (needle) filters.push(containsSql(INCOME_NAME, needle));
    if (query.category) {
      joins.push(Prisma.sql`JOIN "Category" c ON c.id = ${INCOME_CATEGORY_ID}`);
      filters.push(Prisma.sql`c.name = ${query.category}`);
    }
    if (query.paymentMethod) {
      joins.push(INCOME_METHOD_JOIN);
      filters.push(Prisma.sql`${INCOME_METHOD} = ${query.paymentMethod}`);
    }
    sources.push(Prisma.sql`
      SELECT 1 AS tx_kind, i.id AS tx_id, ${calendarDaySql(Prisma.sql`i.received_at`)} AS tx_day, i.received_at AS tx_at,
             ${sortKeySql(query.sort, INCOME_NAME, Prisma.sql`i.amount`)} AS tx_key
        FROM "Income" i ${joins.length > 0 ? Prisma.join(joins, ' ') : Prisma.empty}
       WHERE ${Prisma.join(filters, ' AND ')}`);
  }

  return sources;
};

type PageSqlRow = {
  transfer_id: number | null;
  moves_wallet: boolean;
  total: number;
  kind: number | null;
  id: number;
  date: string;
  description: string;
  amount: unknown;
  category: string | null;
  category_icon: string | null;
  payment_method: string;
};

/** The rows to show: one chunk, or every row when `whole` and the history is short. */
const pageSql = (query: TransactionsPageQuery, whole: boolean) => {
  const order = orderSql(query);
  const cut = (limit: number) =>
    Prisma.sql`SELECT * FROM tx ORDER BY ${order} LIMIT ${limit} OFFSET ${query.offset}`;
  if (!whole) return cut(TRANSACTIONS_CHUNK_SIZE);
  // The planner cannot see through the CASE and assumes 10% of its input. Cutting
  // to a fixed number first keeps that guess small, so the joins still use indexes.
  return Prisma.sql`SELECT * FROM (${cut(TRANSACTIONS_WHOLE_MAX)}) longest ORDER BY ${order}
    LIMIT CASE WHEN (SELECT count(*) FROM tx) > ${TRANSACTIONS_WHOLE_MAX}::int THEN ${TRANSACTIONS_CHUNK_SIZE}::int END`;
};

const queryTransactions = async (
  owner: OwnerFilter,
  query: TransactionsPageQuery,
  whole = false,
): Promise<TransactionsPage> => {
  const sources = matchingRowsSql(owner, query);
  // The total comes from the same statement, so it always matches the rows. The
  // LEFT JOIN keeps it when the offset is past the end.
  const rows = await prisma.$queryRaw<PageSqlRow[]>`
    WITH tx AS MATERIALIZED (${Prisma.join(sources, ' UNION ALL ')}),
    page AS (${pageSql(query, whole)})
    SELECT t.total, page.tx_kind AS kind, page.tx_id AS id, to_char(page.tx_day, 'YYYY-MM-DD') AS date,
           CASE WHEN page.tx_kind = 0 THEN e.description ELSE ${INCOME_NAME} END AS description, coalesce(e.amount, i.amount) AS amount,
           coalesce(e.wallet_debited AND e.wallet_id IS NOT NULL, false) AS moves_wallet,
           coalesce(et.id, itr.id) AS transfer_id,
           c.name AS category, c.icon AS category_icon,
           CASE WHEN page.tx_kind = 0 THEN ${EXPENSE_METHOD} ELSE ${INCOME_METHOD} END AS payment_method
      FROM (SELECT count(*)::int AS total FROM tx) t
      LEFT JOIN page ON true
      LEFT JOIN "Expense" e ON page.tx_kind = 0 AND e.id = page.tx_id
      ${EXPENSE_METHOD_JOIN}
      LEFT JOIN "Income" i ON page.tx_kind = 1 AND i.id = page.tx_id
      ${INCOME_METHOD_JOIN}
      LEFT JOIN "Category" c ON c.id = coalesce(e.category_id, i.category_id, it.category_id)
      LEFT JOIN "Transfer" et ON et.user_expense_id = e.id
      LEFT JOIN "Transfer" itr ON itr.house_income_id = i.id
     ORDER BY ${orderSql(query)}`;

  return {
    total: rows[0]?.total ?? 0,
    rows: rows
      .filter((row) => row.kind !== null)
      .map((row) => ({
        id: row.id,
        date: row.date,
        description: row.description,
        amount: Number(row.amount),
        category: row.category ?? '',
        categoryIcon: row.category_icon,
        paymentMethod: row.payment_method,
        type: row.kind === 0 ? 'expense' : 'income',
        movesWallet: row.moves_wallet,
        transferId: row.transfer_id,
      })),
  };
};

/** One chunk of the history. */
export const listTransactionsPage = (
  owner: OwnerFilter,
  query: TransactionsPageQuery,
): Promise<TransactionsPage> => queryTransactions(owner, query);

type OptionSqlRow = {
  category: string | null;
  icon: string | null;
  payment_method: string | null;
};

/** Every category and payment method in the period, whatever else is filtered. */
export const listTransactionFilterOptions = async (
  owner: OwnerFilter,
  scope: TransactionsScope,
): Promise<TransactionFilterOptions> => {
  const sources: Prisma.Sql[] = [];
  if (scope.type !== 'income') {
    sources.push(Prisma.sql`
      SELECT c.name AS category, c.icon, CASE WHEN g.by_wallet = 1 THEN ${EXPENSE_METHOD} END AS payment_method, g.last_at
        FROM (SELECT e.category_id, e.wallet_id, GROUPING(e.category_id) AS by_wallet, max(${EXPENSE_EFFECTIVE_AT_SQL}) AS last_at
                FROM "Expense" e WHERE ${expenseWhere(owner, scope)}
               GROUP BY GROUPING SETS ((e.category_id), (e.wallet_id))) g
        LEFT JOIN "Category" c ON g.by_wallet = 0 AND c.id = g.category_id
        LEFT JOIN "Wallet" ew ON g.by_wallet = 1 AND ew.id = g.wallet_id`);
  }
  if (scope.type !== 'expense') {
    sources.push(Prisma.sql`
      SELECT c.name AS category, c.icon, ${INCOME_METHOD} AS payment_method, i.last_at
        FROM (SELECT i.wallet_id, i.income_template_id, i.category_id, max(i.received_at) AS last_at
                FROM "Income" i WHERE ${incomeWhere(owner, scope)}
               GROUP BY i.wallet_id, i.income_template_id, i.category_id) i
        ${INCOME_METHOD_JOIN}
        LEFT JOIN "Category" c ON c.id = coalesce(i.category_id, it.category_id)`);
  }

  const rows = await prisma.$queryRaw<OptionSqlRow[]>`
    SELECT category, icon, payment_method FROM (${Prisma.join(sources, ' UNION ALL ')}) o
     ORDER BY last_at DESC NULLS LAST`;

  // Two categories can share a name: the most recently used one gives the icon.
  const icons = new Map<string, string | null>();
  const methods = new Set<string>();
  for (const row of rows) {
    if (row.category && !icons.has(row.category)) icons.set(row.category, row.icon);
    if (row.payment_method) methods.add(row.payment_method);
  }
  return {
    categories: [...icons.keys()].sort().map((name) => ({ name, icon: icons.get(name) ?? null })),
    paymentMethods: [...methods].sort(),
  };
};

/** What the table starts with: a short history whole, or the first chunk of a long one. */
export const loadTransactionsFirstPage = async (
  owner: OwnerFilter,
  query: TransactionsPageQuery,
): Promise<TransactionsFirstPage> => {
  const [page, options] = await Promise.all([
    queryTransactions(owner, query, true),
    listTransactionFilterOptions(owner, query),
  ]);
  return { ...page, ...options };
};
