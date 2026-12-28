'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { getDataVersion, payloadSeenAt } from '@/lib/api/data-version';
import { todayCalendarDate } from '@/lib/calendar-dates';

/** What the browser knew when it asked for this page. One new object per server render. */
export type PanelRequest = { dataVersion: string };

const isOutdated = (request: PanelRequest): boolean =>
  request.dataVersion !== getDataVersion() ||
  todayCalendarDate(new Date(payloadSeenAt(request))) !== todayCalendarDate();

const subscribeNever = () => () => {};

/**
 * The router can hand back a panel it already had (Back, or a quick revisit).
 * True when that panel is from before a write or from another day: the caller
 * shows its skeleton while a new one is requested here. Checked once per
 * server render, so saving on the open panel does not hide it.
 */
export const useOutdatedPanel = (request: PanelRequest): boolean => {
  const router = useRouter();
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [checked, setChecked] = useState<{
    request: PanelRequest;
    outdated: boolean;
  } | null>(null);

  let current = checked;
  if (hydrated && checked?.request !== request) {
    current = { request, outdated: isOutdated(request) };
    setChecked(current);
  }
  const outdated = current?.outdated ?? false;

  useEffect(() => {
    // Offline this would leave the app; PwaLifecycle asks when the network returns.
    if (outdated && navigator.onLine) router.refresh();
  }, [outdated, request, router]);

  return outdated;
};
