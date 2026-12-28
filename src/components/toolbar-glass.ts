/**
 * Liquid-glass chrome for Apple-style toolbar controls, menus and overlays.
 * Specular inset + frosted fill + hairline — matches Toggle OFF glass
 * and Orion hairlines in DESIGN.md.
 */

/**
 * Clustered icon group shell (Agregar + Filtros).
 * Matches Apple liquid-glass capsule: full pill radius, hairline border,
 * frosted translucent fill (icons stay product-specific).
 */
export const TOOLBAR_GLASS_GROUP =
  [
    'flex h-[2.875rem] shrink-0 items-center overflow-hidden rounded-full sm:h-10 sm:px-0.5',
    'border border-black/[0.08] bg-white/80',
    'shadow-panel',
    'backdrop-blur-xl backdrop-saturate-150',
    'dark:border-white/20 dark:bg-white/[0.10]',
    'dark:shadow-panel',
  ].join(' ');

/** Icon slot inside TOOLBAR_GLASS_GROUP — no second glass disc. */
export const TOOLBAR_GLASS_GROUP_ITEM =
  [
    // 44px touch target on phones; 36px from sm.
    'relative size-11 shrink-0 rounded-full border-0 bg-transparent shadow-none sm:size-9',
    'text-foreground/90 hover:bg-black/[0.06] hover:text-foreground',
    'active:bg-black/[0.1] active:opacity-90',
    'dark:hover:bg-white/[0.12] dark:active:bg-white/[0.16]',
    "[&_svg:not([class*='size-'])]:size-[1.15rem]",
    'transition-[background-color,opacity,color] duration-200 ease-out',
    'motion-reduce:transition-none',
  ].join(' ');

export const TOOLBAR_GLASS_GROUP_DIVIDER =
  'mx-0.5 h-4 w-px shrink-0 bg-black/10 dark:bg-white/25';

export const TOOLBAR_GLASS_ICON =
  [
    'relative size-11 shrink-0 rounded-full sm:size-10',
    'border border-black/[0.08] bg-white/80 text-foreground/90',
    'shadow-panel',
    'backdrop-blur-xl backdrop-saturate-150',
    'transition-[background-color,box-shadow,border-color,transform,opacity,color] duration-200 ease-out',
    'hover:bg-white hover:text-foreground',
    'active:scale-[0.96] active:opacity-90',
    'dark:border-white/20 dark:bg-white/[0.10] dark:text-foreground/95',
    'dark:shadow-panel',
    'dark:hover:bg-white/[0.16] dark:hover:border-white/28',
    "[&_svg:not([class*='size-'])]:size-5",
    'motion-reduce:transition-none motion-reduce:active:scale-100',
  ].join(' ');

/** Text + icon capsule (context switcher) — same glass as TOOLBAR_GLASS_ICON. */
export const TOOLBAR_GLASS_PILL =
  [
    'inline-flex h-10 min-w-0 shrink items-center gap-2 rounded-full pr-3 pl-3.5',
    'border border-black/[0.08] bg-white/80 text-foreground/90',
    'shadow-panel',
    'backdrop-blur-xl backdrop-saturate-150',
    'transition-[background-color,border-color,transform,opacity,color] duration-200 ease-out',
    'hover:bg-white hover:text-foreground',
    'active:scale-[0.98] active:opacity-90',
    'outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
    'dark:border-white/20 dark:bg-white/[0.10] dark:text-foreground/95',
    'dark:shadow-panel',
    'dark:hover:bg-white/[0.16] dark:hover:border-white/28',
    'data-[state=open]:bg-white dark:data-[state=open]:bg-white/[0.16]',
    'motion-reduce:transition-none motion-reduce:active:scale-100',
  ].join(' ');

/** Cancel / tinted text control — frosted tint, not solid fill. */
export const TOOLBAR_GLASS_CANCEL =
  [
    'h-11 shrink-0 rounded-full px-3.5 text-body font-medium text-primary-text sm:h-10',
    'border border-primary/20 bg-primary/10',
    'shadow-panel',
    'backdrop-blur-xl backdrop-saturate-150',
    'transition-[background-color,border-color,transform,opacity] duration-200 ease-out',
    'hover:bg-primary/15 hover:border-primary/30',
    'active:scale-[0.98] active:opacity-90',
    'dark:border-primary/35 dark:bg-primary/20',
    'dark:shadow-panel',
    'dark:hover:bg-primary/28',
    'motion-reduce:transition-none motion-reduce:active:scale-100',
  ].join(' ');

/** Near-opaque glass of dialogs and sheets. Radius and borders belong to the primitive. */
export const GLASS_OVERLAY_CLASS = 'glass-overlay';

/** The one tooltip surface. */
export const GLASS_TOOLTIP_CLASS =
  'rounded-lg border border-black/10 bg-popover/95 text-foreground shadow-panel backdrop-blur-xl dark:border-white/[0.12]';

/** Surface of every menu and select list: `ui/dropdown-menu` and `ui/select` bring it. */
export const GLASS_MENU_PANEL_CLASS =
  [
    'rounded-2xl p-1.5',
    'border border-black/10 bg-popover/95 text-popover-foreground shadow-panel',
    'backdrop-blur-2xl backdrop-saturate-150',
    'dark:border-white/[0.12] dark:bg-[rgb(9_14_29/0.92)]',
  ].join(' ');

/** Row of a menu or select: 44px on phones, 36px from `md`. */
export const GLASS_MENU_ROW_CLASS = 'min-h-11 rounded-lg md:min-h-9';

/** Two-line action row inside a menu: icon pill + title + hint. */
export const GLASS_MENU_ITEM_CLASS =
  'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

export const GLASS_MENU_ICON_PILL_CLASS =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-info/15 text-status-info ring-1 ring-status-info/25 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:!text-status-info";

/** Search field — frosted capsule (idle pill or takeover field). */
export const TOOLBAR_GLASS_FIELD =
  [
    'h-11 w-full rounded-full border border-black/[0.08] bg-white/80',
    // 16px on phones: iPhone Safari zooms the page on a smaller field.
    'pr-4 pl-11 text-base shadow-panel sm:h-10 sm:text-body',
    'backdrop-blur-xl backdrop-saturate-150',
    'placeholder:text-muted-foreground/80',
    'focus-visible:border-primary/35 focus-visible:ring-2 focus-visible:ring-primary/20',
    'dark:border-white/20 dark:bg-white/[0.10]',
    'dark:shadow-panel',
  ].join(' ');

/**
 * Idle search affordance (icon + “Buscar” label) — desktop only.
 * Mobile uses a circular glass icon button instead.
 */
export const TOOLBAR_GLASS_SEARCH_PILL =
  [
    'inline-flex h-10 w-[350px] max-w-[350px] shrink-0 items-center gap-2 rounded-full px-3.5',
    'border border-black/[0.08] bg-white/80 text-foreground/70',
    'shadow-panel',
    'backdrop-blur-xl backdrop-saturate-150',
    'transition-[background-color,border-color,box-shadow,transform,opacity,width] duration-300 ease-out',
    'hover:bg-white hover:text-foreground',
    'active:scale-[0.98]',
    'dark:border-white/20 dark:bg-white/[0.10]',
    'dark:shadow-panel',
    'dark:hover:bg-white/[0.16]',
    'motion-reduce:transition-none motion-reduce:active:scale-100',
  ].join(' ');

/** Phone dock capsule, also drawn while the dock loads. */
export const MOBILE_DOCK_SHELL_CLASS =
  [
    'relative grid h-(--dock-bar-height) grid-cols-5 items-center overflow-hidden rounded-full',
    'border border-black/10 bg-background/70 shadow-panel',
    'supports-[backdrop-filter]:bg-background/45 backdrop-blur-2xl backdrop-saturate-180',
    'dark:border-white/[0.12] dark:bg-[rgb(9_14_29/0.6)] dark:supports-[backdrop-filter]:bg-[rgb(9_14_29/0.4)] dark:shadow-panel',
    'before:pointer-events-none before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-black/20 before:to-transparent',
    'dark:before:via-white/40',
  ].join(' ');
