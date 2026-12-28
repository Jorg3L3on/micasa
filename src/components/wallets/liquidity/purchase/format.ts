import { currentCalendarYear, formatDisplayDate, formatMonthPhrase, formatMonthShort, formatMonthTitle } from '@/lib/calendar-dates';
import { formatMoney } from '@/lib/money';
import type { PurchasePlan } from '@/lib/finance/purchase-simulation/plan';
import { RED_QUINCENAS_LIMIT, type QuincenaRow, type VerdictFacts, type VerdictLevel } from '@/lib/finance/purchase-simulation/series';
import { PURCHASE_COPY } from '@/components/wallets/liquidity/purchase/copy';

/** Pure text and grouping helpers for the Simular compra tab (MIC-I17). */

type QRef = Pick<QuincenaRow, 'year' | 'month' | 'period'>;

const ord = (r: QRef) => (r.period === 'FIRST' ? '1ª' : '2ª');

/** `2ª dic`, `1ª ene 27` outside the current year. */
export const quincenaShort = (r: QRef, now = new Date()) =>
  `${ord(r)} ${formatMonthShort(r.month)}${r.year !== currentCalendarYear(now) ? ` ${String(r.year).slice(2)}` : ''}`;

/** `2ª de diciembre`; adds the year when it is in a past month or more than 11 months away. */
export const quincenaMid = (r: QRef, now = new Date()) => {
  const today = new Date(now.toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
  const ahead = (r.year - today.getFullYear()) * 12 + (r.month - (today.getMonth() + 1));
  return `${ord(r)} de ${formatMonthPhrase(r.month)}${ahead > 11 || ahead < 0 ? ` de ${r.year}` : ''}`;
};

export const quincenaTitle = (r: QRef, now = new Date()) =>
  `${ord(r)} quincena de ${formatMonthPhrase(r.month)}${r.year !== currentCalendarYear(now) ? ` ${r.year}` : ''}`;

export const quincenaRange = (r: QuincenaRow) =>
  `${formatDisplayDate(r.startYmd)} – ${formatDisplayDate(r.endYmd)}`;

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const joinNames = (names: string[]) => {
  const shown = names.slice(0, 3).map((n) => `la ${n}`);
  if (names.length > 3) return `${shown.join(', ')} y ${names.length - 3} más`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} y ${shown.at(-1)}`;
};

const countQuincenas = (n: number) => `${n} ${n === 1 ? 'quincena' : 'quincenas'}`;

/** Said only when there are other quincenas. */
const othersWithMoney = (n: number) =>
  n <= 0 ? '' : n === 1 ? ' La otra quincena sigue con dinero.' : ` Las otras ${n} quincenas siguen con dinero.`;

/** Keeps the minus sign with its amount when the line breaks. */
export const keepSign = (text: string) => text.replace(/-\$/g, '-\u2060$');

export type VerdictCopy = {
  level: VerdictLevel;
  chip: string;
  headline: string;
  sentence: string;
  justa: string | null;
  compare: string;
  scope: string;
};

export function verdictCopy(
  facts: VerdictFacts,
  rows: QuincenaRow[],
  plan: PurchasePlan,
  cardName: string | null,
  now = new Date(),
): VerdictCopy {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const mid = (key: string) => quincenaMid(byKey.get(key)!, now);
  const n = facts.redKeys.length;
  let headline = '';
  let sentence: string;
  if (facts.level === 'green') {
    headline = 'Sí te alcanza';
    sentence = `${facts.quincenas === 1 ? 'Tu quincena no queda en rojo' : `Ninguna de tus ${facts.quincenas} quincenas queda en rojo`}. Lo más justo es la ${mid(facts.tightestKey)}: te quedarían ${formatMoney(facts.tightestSaldo)} en tus cuentas.`;
  } else if (facts.level === 'amber') {
    headline = `Te alcanza, pero aprieta ${n === 1 ? '1 quincena' : `${n} quincenas`}`;
    sentence = `${cap(joinNames(facts.redKeys.map(mid)))} ${n === 1 ? 'quedaría' : 'quedarían'} en rojo: te faltarían hasta ${formatMoney(-facts.tightestSaldo)}.${othersWithMoney(facts.quincenas - n)}`;
  } else {
    const card = cardName ?? 'la tarjeta';
    const parts: string[] = [];
    if (facts.overLimitBy > 0) {
      // The card limit and the money are different problems: say which one fails.
      headline = n >= RED_QUINCENAS_LIMIT ? 'No te alcanza' : `No cabe en ${card}`;
      parts.push(
        n === 0
          ? `Tu dinero sí alcanza: ninguna de tus ${facts.quincenas} quincenas queda en rojo. Lo que no alcanza es tu disponible en ${card}: te faltan ${formatMoney(facts.overLimitBy)} y la tienda podría rechazarla.`
          : `Tu disponible en ${card} no alcanza: te faltan ${formatMoney(facts.overLimitBy)} y la tienda podría rechazarla.`,
      );
    } else {
      headline = 'No te alcanza';
    }
    if (n > 0) {
      parts.push(`${n} de ${countQuincenas(facts.quincenas)} ${n === 1 ? 'quedaría' : 'quedarían'} en rojo; la peor, la ${mid(facts.tightestKey)}, con ${formatMoney(facts.tightestSaldo)} en tus cuentas.`);
    }
    sentence = parts.join(' ');
  }
  if (facts.baselineRedCount > 0 && facts.level !== 'green') {
    const added = facts.newRedKeys.length;
    sentence += ` Sin la compra ya tenías ${countQuincenas(facts.baselineRedCount)} en rojo; la compra ${added === 0 ? 'no agrega ninguna' : `agrega ${added}`}.`;
  }
  const j = facts.justaKeys.length;
  const justa =
    j > 0 && facts.level !== 'red'
      ? `Ojo: ${j === 1 ? '1 quincena queda justa' : `${j} quincenas quedan justas`} (te sobraría menos del 10% de lo que entra), por ejemplo la ${mid(facts.justaKeys[0])}.`
      : null;
  const last = rows.at(-1)!;
  return {
    level: facts.level,
    chip: PURCHASE_COPY.chip[facts.level],
    headline,
    sentence,
    justa,
    compare: `Sin la compra: ${facts.baselineRedCount === 0 ? 'ninguna quincena en rojo' : `${facts.baselineRedCount} en rojo`}; lo más justo sería ${formatMoney(facts.baselineTightest)}.`,
    scope: `Desde hoy hasta la ${quincenaMid(last, now)} · ${countQuincenas(facts.quincenas)}${plan.lastDueDate > last.endYmd ? ' · el periodo termina antes del último pago' : ''}`,
  };
}

export type Granularity = 'quincena' | 'mes' | 'año';

export const granularityFor = (count: number): Granularity =>
  count <= 48 ? 'quincena' : count <= 240 ? 'mes' : 'año';

export type ChartUnit = {
  key: string;
  label: string;
  axisLabel: string;
  sub: string;
  keys: string[];
  /** Quincena selected when this unit is tapped: the tightest one inside it. */
  selectKey: string;
  entra: number;
  comprometido: number;
  compra: number;
  /** Money in the accounts when the unit closes, with and without the purchase. */
  saldo: number;
  saldoSin: number;
  /** What the unit adds or takes by itself. */
  queda: number;
  estimated: boolean;
  redCount: number;
};

export function groupUnits(rows: QuincenaRow[], g: Granularity, now = new Date()): ChartUnit[] {
  if (g === 'quincena') {
    return rows.map((r) => ({
      key: r.key,
      label: quincenaShort(r, now),
      axisLabel: r.period === 'FIRST' ? `${formatMonthShort(r.month)}${r.month === 1 ? ` ${String(r.year).slice(2)}` : ''}` : '',
      sub: quincenaRange(r),
      keys: [r.key],
      selectKey: r.key,
      entra: r.entra,
      comprometido: r.comprometido,
      compra: r.compra,
      saldo: r.saldo,
      saldoSin: r.saldoSin,
      queda: r.queda,
      estimated: r.estimated,
      redCount: r.saldo < 0 ? 1 : 0,
    }));
  }
  const groups = new Map<string, QuincenaRow[]>();
  for (const r of rows) {
    const k = g === 'mes' ? `${r.year}-${String(r.month).padStart(2, '0')}` : String(r.year);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const step = g === 'mes' ? (groups.size <= 60 ? 3 : 6) : groups.size <= 15 ? 1 : 5;
  return [...groups.entries()].map(([key, list], i) => {
    const first = list[0];
    const last = list.at(-1)!;
    const tight = list.reduce((a, b) => (b.saldo < a.saldo ? b : a));
    const sum = (f: keyof Pick<QuincenaRow, 'entra' | 'comprometido' | 'compra' | 'queda'>) =>
      Math.round(list.reduce((s, r) => s + r[f], 0) * 100) / 100;
    const redCount = list.filter((r) => r.saldo < 0).length;
    const label = g === 'mes' ? `${formatMonthTitle(first.month)} ${first.year}` : String(first.year);
    const showAxis = g === 'mes' ? (first.month - 1) % step === 0 : i % step === 0;
    return {
      key,
      label,
      axisLabel: showAxis ? (g === 'mes' ? `${formatMonthShort(first.month)}${first.month === 1 ? ` ${String(first.year).slice(2)}` : ''}` : String(first.year)) : '',
      sub: redCount === 0 ? `Las ${list.length} quincenas con dinero` : `${redCount} ${redCount === 1 ? 'quincena' : 'quincenas'} en rojo`,
      keys: list.map((r) => r.key),
      selectKey: tight.key,
      entra: sum('entra'),
      comprometido: sum('comprometido'),
      compra: sum('compra'),
      saldo: last.saldo,
      saldoSin: last.saldoSin,
      queda: sum('queda'),
      estimated: list.every((r) => r.estimated),
      redCount,
    };
  });
}

export const levelTone = (level: VerdictLevel) =>
  level === 'green' ? 'success' : level === 'amber' ? 'pending' : 'overdue';

/**
 * Round axis ticks for the quincena chart: a step of 1, 2, 2.5 or 5 × 10ⁿ
 * (about three steps over the range), the top just above the tallest bar and
 * the bottom just below the deepest one. $0 is always a tick.
 */
export function niceTicks(maxPositive: number, maxNegative: number) {
  const pos = Math.max(0, maxPositive);
  const neg = Math.max(0, maxNegative);
  const range = pos + neg || 1;
  const raw = range / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  const top = pos > 0 ? Math.ceil(pos / step) * step : 0;
  const bottom = neg > 0 ? Math.ceil(neg / step) * step : 0;
  const ticks: number[] = [];
  for (let v = -bottom; v <= top + step / 2; v += step) ticks.push(Math.round(v * 100) / 100 || 0);
  return { top: top || step, bottom, step, ticks: top ? ticks : [...ticks, step] };
}
