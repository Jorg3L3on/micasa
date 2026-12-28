/**
 * Bottom inset that clears the mobile dock.
 * The length lives once in `globals.css` (`--dock-clearance` =
 * dock bar + max(safe-area-inset-bottom, float gap)).
 * The app layout uses these classes; pages must not add their own pb-*.
 * Sheets cover the dock and only clear the safe area.
 */

/** Same inset, but only where the dock shows (it is `rail:hidden`). */
export const DOCK_CLEARANCE_PADDING_MOBILE_CLASS =
  'pb-(--dock-clearance) rail:pb-6';

/** Outer padding of the dock itself (safe area, at least the float gap). */
export const DOCK_FLOAT_PADDING_CLASS =
  'pb-[max(env(safe-area-inset-bottom,0px),var(--dock-float-gap))]';
