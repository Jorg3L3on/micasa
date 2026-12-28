import type { CSSProperties } from 'react';
import {
  inferLenderProviderIconKey,
  isFonacotLenderName,
} from '@/lib/finance/lender-identity';
import { getProviderBrandColor } from '@/lib/provider-card-style';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';

/** For lenders without a brand. Existing app colors only. */
const FALLBACK_COLORS = [
  'var(--status-info)',
  AURA_TONE_HEX.emerald,
  AURA_TONE_HEX.violet,
  AURA_TONE_HEX.amber,
  AURA_TONE_HEX.blue,
] as const;

const nameIndex = (name: string): number =>
  [...name.trim().toLowerCase()].reduce(
    (total, letter) => (total + letter.charCodeAt(0)) % FALLBACK_COLORS.length,
    0,
  );

/** One stable color per lender: ring, debt bar, chart and card glow. */
export const getLenderColor = (
  name: string,
  providerIconKey?: string | null,
): string => {
  const brand = getProviderBrandColor(
    inferLenderProviderIconKey(name, providerIconKey),
  );
  if (brand) return brand;
  return isFonacotLenderName(name)
    ? FALLBACK_COLORS[0]
    : FALLBACK_COLORS[nameIndex(name)]!;
};

/** Up to two letters for a lender without a logo: "Tienda Sol" is TS. */
export const getLenderInitials = (name: string): string => {
  if (isFonacotLenderName(name)) return 'FC';
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? '').slice(0, 2);
  return letters.toUpperCase();
};

/** `color` at some opacity. Works with hex and with CSS variables. */
export const fadeColor = (color: string, opacity: number): string =>
  `color-mix(in srgb, ${color} ${Math.round(opacity * 1000) / 10}%, transparent)`;

/** Same corner glow as `getAuraBloomImage`, for any CSS color. */
export const getCardGlow = (
  color: string | null,
  strength = 1,
): CSSProperties | undefined =>
  color
    ? {
        backgroundImage: `radial-gradient(85% 120% at 0% 0%, ${fadeColor(color, 0.2 * strength)} 0%, transparent 60%), radial-gradient(70% 100% at 100% 100%, ${fadeColor(color, 0.08 * strength)} 0%, transparent 65%)`,
      }
    : undefined;
