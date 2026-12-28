import { useSyncExternalStore } from 'react';

/** Same condition as the `rail:` variant in globals.css. */
const RAIL_QUERY = '(min-width: 48rem) and (min-height: 31.25rem)';

const subscribe = (onStoreChange: () => void) => {
  const media = window.matchMedia(RAIL_QUERY);
  media.addEventListener('change', onStoreChange);
  return () => media.removeEventListener('change', onStoreChange);
};

/**
 * The phone dock replaces the desktop rail: below `md`, and on a phone in
 * landscape. False on the server and until hydration.
 */
export const useIsDockLayout = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => !window.matchMedia(RAIL_QUERY).matches,
    () => false,
  );
