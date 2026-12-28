'use client';

import { useEffect } from 'react';
import { useTheme } from 'next-themes';

/** Page background of each theme (`--background` in globals.css), as the browser bar needs it. */
const THEME_COLOR = { dark: '#060914', light: '#e9ebf0' } as const;

/** Safari and Chrome paint their bar with `theme-color`: keep it on the theme the user chose. */
export const ThemeColorSync = () => {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    if (resolvedTheme !== 'dark' && resolvedTheme !== 'light') return;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.setAttribute('content', THEME_COLOR[resolvedTheme]);
    }
  }, [resolvedTheme]);

  return null;
};
