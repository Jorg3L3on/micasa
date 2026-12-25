'use client';

import { useCallback, useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import {
  expireClientData,
  getDataVersion,
} from '@/lib/api/data-version';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { getCurrentMonthlyPanelHref } from '@/lib/fortnight-calendar';
import {
  getResumeAction,
  isStandaloneDisplay,
  PWA_CONNECTION_RESTORED_EVENT,
} from '@/lib/pwa/pwa-launch';

/** `focus` and `visibilitychange` arrive together; one refresh is enough. */
const RETURN_REFRESH_MIN_MS = 5_000;

/** Pages whose amounts come inside the server page, not from browser reads. */
const SERVER_DATA_PATHS =
  /^\/(transactions|settings\/(expense|income)-templates)\/?$/;

/**
 * Keeps the open screen current: coming back to the tab, reconnecting, or
 * browser Back after a write. In the installed app it also follows a month
 * rollover. Cold-launch redirects run earlier, in `buildLaunchRedirectScript`.
 */
export function PwaLifecycle() {
  const router = useRouter();
  const pathname = usePathname();
  const refreshPanel = useMonthlyPanelRefresh();
  const pathnameRef = useRef(pathname);
  const hiddenRef = useRef<{ at: number; currentHref: string } | null>(null);

  /** When and on which day the open screen last read its data. */
  const loadedRef = useRef({ at: 0, day: '' });
  const markLoaded = useCallback(() => {
    loadedRef.current = { at: Date.now(), day: todayCalendarDate() };
  }, []);

  useEffect(() => {
    pathnameRef.current = pathname;
    markLoaded();
  }, [markLoaded, pathname]);

  /** Resolves `false` when the screen has no browser reads to run again. */
  const refreshInPlace = useCallback(async () => {
    markLoaded();
    try {
      return await refreshPanel();
    } catch (error) {
      console.error('Error refreshing the open screen:', error);
      return true;
    }
  }, [markLoaded, refreshPanel]);

  const refreshCurrentView = useCallback(async () => {
    if (!(await refreshInPlace())) router.refresh();
  }, [refreshInPlace, router]);

  useEffect(() => {
    if (!isStandaloneDisplay()) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenRef.current = {
          at: Date.now(),
          currentHref: getCurrentMonthlyPanelHref(),
        };
        return;
      }

      const hidden = hiddenRef.current;
      hiddenRef.current = null;
      if (!hidden) return;

      const action = getResumeAction({
        hiddenAt: hidden.at,
        hiddenCurrentHref: hidden.currentHref,
        pathname: window.location.pathname,
        search: window.location.search,
        now: new Date(),
      });
      if (action.type === 'redirect') {
        router.replace(action.href);
        return;
      }
      if (action.type === 'refresh') void refreshCurrentView();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refreshCurrentView, router]);

  // After the installed-app handler above, which may have refreshed already.
  useEffect(() => {
    const handleReturn = () => {
      if (document.visibilityState !== 'visible') return;
      expireClientData();
      const { at, day } = loadedRef.current;
      if (Date.now() - at < RETURN_REFRESH_MIN_MS) return;
      // Never under an open form: new data could reset what is being typed.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (day !== todayCalendarDate()) router.refresh();
      void refreshInPlace();
    };

    document.addEventListener('visibilitychange', handleReturn);
    window.addEventListener('focus', handleReturn);
    window.addEventListener('pageshow', handleReturn);
    return () => {
      document.removeEventListener('visibilitychange', handleReturn);
      window.removeEventListener('focus', handleReturn);
      window.removeEventListener('pageshow', handleReturn);
    };
  }, [refreshInPlace, router]);

  // Browser Back shows a server page as it was. The Panel checks itself
  // (`useOutdatedPanel`) and browser reads run again; these pages do neither.
  const versionRef = useRef<string | null>(null);
  useEffect(() => {
    versionRef.current ??= getDataVersion();
    const refreshAfterWrite = () => {
      if (!SERVER_DATA_PATHS.test(window.location.pathname)) return;
      if (versionRef.current === getDataVersion()) return;
      versionRef.current = getDataVersion();
      router.refresh();
    };
    // Next tick: the router must have gone back before it can refresh.
    const handlePopState = () => setTimeout(refreshAfterWrite);
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [router]);

  useEffect(() => {
    const handleConnectionRestored = () => {
      expireClientData();
      void refreshCurrentView();
    };
    window.addEventListener(
      PWA_CONNECTION_RESTORED_EVENT,
      handleConnectionRestored,
    );
    return () =>
      window.removeEventListener(
        PWA_CONNECTION_RESTORED_EVENT,
        handleConnectionRestored,
      );
  }, [refreshCurrentView]);

  return null;
}
