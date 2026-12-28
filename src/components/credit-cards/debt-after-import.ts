/** Providers whose statement total becomes the card's debt when an import adjusts it. */
const TOTAL_BECOMES_DEBT = new Set(['MERCADO_PAGO', 'DIDI_CARD']);

/**
 * Debt the import leaves on the card, or null when the preview cannot tell:
 * C&A and Liverpool use a separate balance line that the preview does not carry.
 */
export const debtAfterImport = (
  provider: string,
  totalDue: number | null,
): number | null =>
  totalDue != null && TOTAL_BECOMES_DEBT.has(provider) ? totalDue : null;
