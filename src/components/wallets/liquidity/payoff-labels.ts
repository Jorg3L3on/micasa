/** Names over the payoff checks of the Proyección chart. */

export type LabelAnchor = 'start' | 'middle' | 'end';
export type PayoffLabelPlacement = { text: string; anchor: LabelAnchor };

export const PAYOFF_LABEL_FONT = 10;
/** Average width of a semibold character at `PAYOFF_LABEL_FONT`, a little generous. */
const CHAR_WIDTH = 6;
const GAP = 8;
const MAX_CHARS = 21;

export const stripPayoffPrefix = (title: string): string =>
  title.replace(/^Terminas de pagar\s+/i, '');

/**
 * Which months get their payoff name, for points spread evenly over `plotWidth`.
 * A name that would touch the previous one is left out: the check stays and the
 * tooltip has the name. Names at the ends open inwards.
 */
export const placePayoffLabels = (
  rows: readonly { monthKey: string; eventNames: readonly string[] }[],
  plotWidth: number,
): Map<string, PayoffLabelPlacement> => {
  const placed = new Map<string, PayoffLabelPlacement>();
  if (plotWidth <= 0) return placed;
  const step = rows.length > 1 ? plotWidth / (rows.length - 1) : 0;
  let lastRight = -Infinity;
  rows.forEach((row, index) => {
    if (row.eventNames.length === 0) return;
    const name =
      row.eventNames.length > 1
        ? `${row.eventNames.length} pagos terminan`
        : (row.eventNames[0] ?? '');
    const text = name.length > MAX_CHARS ? `${name.slice(0, MAX_CHARS - 1).trimEnd()}…` : name;
    const width = text.length * CHAR_WIDTH;
    const center = rows.length > 1 ? index * step : plotWidth / 2;
    const anchor: LabelAnchor =
      center - width / 2 < 0 ? 'start' : center + width / 2 > plotWidth ? 'end' : 'middle';
    const left = anchor === 'start' ? center : anchor === 'end' ? center - width : center - width / 2;
    if (left < lastRight + GAP) return;
    lastRight = left + width;
    placed.set(row.monthKey, { text, anchor });
  });
  return placed;
};
