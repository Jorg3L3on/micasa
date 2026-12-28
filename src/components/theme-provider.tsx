'use client';

import * as React from 'react';
import { ThemeProvider as NextThemesProvider, useTheme } from 'next-themes';
import { startThemeViewTransition } from '@/components/motion/theme-toggle';
import { ThemeColorSync } from '@/components/theme-color-sync';

/** Cmd/Ctrl + Shift + D. A plain letter would change the theme by accident. */
const ThemeHotkey = () => {
  const { setTheme, resolvedTheme } = useTheme();

  React.useEffect(() => {
    const handleHotkey = (event: KeyboardEvent) => {
      const isCmdShiftD =
        event.key.toLowerCase() === 'd' &&
        event.shiftKey &&
        (event.metaKey || event.ctrlKey);

      if (!isCmdShiftD) return;

      event.preventDefault();
      const reduce = window.matchMedia(
        '(prefers-reduced-motion: reduce)',
      ).matches;
      startThemeViewTransition(
        () => {
          setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
        },
        { variant: 'circle', start: 'center', reduceMotion: reduce },
      );
    };

    window.addEventListener('keydown', handleHotkey);
    return () => window.removeEventListener('keydown', handleHotkey);
  }, [resolvedTheme, setTheme]);

  return null;
};

export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  return (
    <NextThemesProvider {...props}>
      <ThemeHotkey />
      <ThemeColorSync />
      {children}
    </NextThemesProvider>
  );
}
