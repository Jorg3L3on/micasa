'use client';

import { useTheme } from 'next-themes';
import { useClientMounted } from '@/hooks/use-client-mounted';
import type { MaybeProviderCardScheme } from '@/lib/provider-card-style';

/**
 * Theme for provider cards. Null on the server and in the first client paint,
 * where the theme is unknown: `getProviderCardStyle` then returns nothing and
 * the card draws its neutral face, which follows the theme through CSS.
 */
export function useProviderCardScheme(): MaybeProviderCardScheme {
  const { resolvedTheme } = useTheme();
  const mounted = useClientMounted();
  if (!mounted) return null;
  return resolvedTheme === 'dark' ? 'dark' : 'light';
}
