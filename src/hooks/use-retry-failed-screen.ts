'use client';

import { startTransition, useCallback, useEffect, useEffectEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/** Screens the user left while they showed an error. */
const leftFailed = new Set<string>();

/**
 * For the message shown when the server could not render a screen. The router
 * may keep that failed page and show it again on the next visit, so coming
 * back asks the server again. Returns the same retry, for a button.
 */
export const useRetryFailedScreen = (reset?: () => void): (() => void) => {
  const router = useRouter();
  const pathname = usePathname();

  const retry = useCallback(() => {
    startTransition(() => {
      router.refresh();
      reset?.();
    });
  }, [router, reset]);

  const retryIfReturning = useEffectEvent(() => {
    if (leftFailed.delete(pathname)) retry();
  });
  useEffect(() => {
    retryIfReturning();
    return () => {
      // Still here: the retry replaced the message, the user did not leave.
      if (window.location.pathname !== pathname) leftFailed.add(pathname);
    };
  }, [pathname]);

  return retry;
};
