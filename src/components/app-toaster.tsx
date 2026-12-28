'use client';

import { useTheme } from 'next-themes';
import { Toaster } from 'sonner';
import { cn } from '@/lib/utils';

/**
 * Below the header: a toast must not cover its buttons, and Safari tints its
 * bar with the color of anything fixed at the very top of the page.
 */
const TOP_OFFSET = 'calc(env(safe-area-inset-top) + 4.5rem)';

/** The only toaster. Glass surface in both themes; the status color stays on the icon. */
export const AppToaster = () => {
  const { resolvedTheme } = useTheme();

  return (
    <Toaster
      theme={resolvedTheme === 'light' ? 'light' : 'dark'}
      position="top-center"
      offset={{ top: TOP_OFFSET }}
      mobileOffset={{ top: TOP_OFFSET, left: '1rem', right: '1rem' }}
      containerAriaLabel="Avisos"
      toastOptions={{
        closeButtonAriaLabel: 'Cerrar aviso',
        classNames: {
          toast: cn(
            // A modal dialog turns off pointer events on the page: keep "Deshacer" usable.
            'glass-overlay pointer-events-auto rounded-2xl! border! font-sans! text-foreground!',
            'gap-2.5! px-4! py-3! text-sm!',
          ),
          title: 'font-medium! break-words',
          description: 'text-muted-foreground! break-words',
          actionButton:
            'h-9! shrink-0 rounded-full! bg-primary/15! px-3! text-sm! font-semibold! text-primary-text!',
          cancelButton: 'h-9! rounded-full! bg-muted! px-3! text-sm! text-foreground!',
          success: '[&_[data-icon]]:text-status-success',
          error: '[&_[data-icon]]:text-status-overdue',
          warning: '[&_[data-icon]]:text-status-pending',
          info: '[&_[data-icon]]:text-status-info',
        },
      }}
    />
  );
};
