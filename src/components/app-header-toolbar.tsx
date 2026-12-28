'use client';

import {
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useState,
  Suspense,
  type FocusEvent,
  type ReactNode,
  type CSSProperties,
} from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, MoreHorizontal, Plus, Search } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import PageTitle, {
  useAppHomeHref,
  useAppPageTitle,
} from '@/components/PageTitle';
import { QuickCaptureMenuItems } from '@/components/quick-capture/QuickCaptureMenuItems';
import { ToolbarFiltersControl } from '@/components/toolbar-filters-control';
import {
  GLASS_MENU_ICON_PILL_CLASS,
  GLASS_MENU_ITEM_CLASS,
  TOOLBAR_GLASS_CANCEL,
  TOOLBAR_GLASS_FIELD,
  TOOLBAR_GLASS_GROUP,
  TOOLBAR_GLASS_GROUP_DIVIDER,
  TOOLBAR_GLASS_GROUP_ITEM,
  TOOLBAR_GLASS_ICON,
  TOOLBAR_GLASS_SEARCH_PILL,
} from '@/components/toolbar-glass';
import { useToolbarActions } from '@/context/toolbar-actions-context';
import { useCreateAction } from '@/hooks/use-create-action';
import { isDockCreateLabel } from '@/lib/ui/page-create-action';
import { useFinanceContext } from '@/context/finance-context';
import { buildOwnerQuery } from '@/lib/api/client-fetch';
import { navigateWithTransitionType } from '@/lib/ui/wallet-card-view-transition';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { TeamSwitcher, TeamSwitcherShell } from '@/components/team-switcher';

const takeoverTransition = {
  duration: 0.28,
  ease: [0.22, 1, 0.36, 1] as const,
};

const TITLE_GAP_PX = 8;

/** The list is filtered by a text while the field is closed. */
const SEARCH_APPLIED_CLASS =
  'border-primary/35 bg-primary/15 text-foreground dark:border-primary/45 dark:bg-primary/25';

/** Side padding that also clears the notch in landscape. */
const BAR_PADDING_CLASS =
  'pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pr-[max(1.25rem,env(safe-area-inset-right))] sm:pl-[max(1.25rem,env(safe-area-inset-left))]';

function ToolbarIconButton({
  label,
  onClick,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn(TOOLBAR_GLASS_ICON, className)}
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Header chrome loaded only on the client to avoid Radix hydration mismatches. */
export default function AppHeaderToolbar() {
  const router = useRouter();
  const pathname = usePathname();
  const isMobile = useIsMobile();
  const reduceMotion = useReducedMotion();
  const homeHref = useAppHomeHref();
  const { context } = useFinanceContext();
  const { title, showBack } = useAppPageTitle();
  const {
    search,
    filters,
    overflow,
    leadingAction,
    searchMode,
    setSearchMode,
  } = useToolbarActions();
  const createAction = useCreateAction();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchChromeRef = useRef<HTMLDivElement>(null);
  const idleBarRef = useRef<HTMLDivElement>(null);
  const leftClusterRef = useRef<HTMLDivElement>(null);
  const rightClusterRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const [titleStyle, setTitleStyle] = useState<CSSProperties>({
    left: '50%',
    maxWidth: '40%',
  });

  const searchActive = Boolean(search && searchMode);

  /**
   * Hierarchical hub details: push the list with nav-back (not history.back)
   * so DirectionalTransition (and card morph where used) run.
   * - Billeteras: `/wallets/[id]` or `/credit-cards/[id]` → `/wallets`
   * - Metas: `/settings/metas/[id]` → `/settings/metas`
   */
  const hierarchicalBackHref = useMemo(() => {
    const segments = pathname.split('/').filter(Boolean);
    const q = buildOwnerQuery(context).toString();
    const withOwner = (path: string) => (q ? `${path}?${q}` : path);

    if (segments[0] === 'credit-cards' && Boolean(segments[1])) {
      return withOwner('/wallets');
    }
    if (
      segments[0] === 'wallets' &&
      Boolean(segments[1]) &&
      segments[1] !== 'liquidity'
    ) {
      return withOwner('/wallets');
    }
    if (
      segments[0] === 'settings' &&
      segments[1] === 'metas' &&
      Boolean(segments[2])
    ) {
      return withOwner('/settings/metas');
    }
    return null;
  }, [pathname, context]);

  const updateTitlePosition = useCallback(() => {
    const bar = idleBarRef.current;
    const left = leftClusterRef.current;
    const right = rightClusterRef.current;
    if (!bar || !left || !right) return;

    const barRect = bar.getBoundingClientRect();
    const leftRect = left.getBoundingClientRect();
    const rightRect = right.getBoundingClientRect();

    const start = leftRect.right - barRect.left + TITLE_GAP_PX;
    const end = rightRect.left - barRect.left - TITLE_GAP_PX;
    const maxWidth = Math.max(0, end - start);
    // Centered on the screen; a side cluster only pushes it as far as it must.
    const heading = titleRef.current?.firstElementChild;
    const half = Math.min(heading?.scrollWidth ?? maxWidth, maxWidth) / 2;
    const center = Math.min(Math.max(barRect.width / 2, start + half), end - half);

    setTitleStyle({
      left: center,
      maxWidth,
    });
  }, []);

  useLayoutEffect(() => {
    if (searchActive) return;
    updateTitlePosition();

    const ro = new ResizeObserver(() => {
      updateTitlePosition();
    });
    if (idleBarRef.current) ro.observe(idleBarRef.current);
    if (leftClusterRef.current) ro.observe(leftClusterRef.current);
    if (rightClusterRef.current) ro.observe(rightClusterRef.current);
    if (titleRef.current) ro.observe(titleRef.current);
    window.addEventListener('resize', updateTitlePosition);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateTitlePosition);
    };
  }, [
    searchActive,
    updateTitlePosition,
    showBack,
    isMobile,
    title,
    search,
    filters,
    createAction,
    overflow,
    leadingAction,
  ]);

  useEffect(() => {
    if (!searchActive) return;
    const id = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [searchActive]);

  const ownerQueryString = buildOwnerQuery(context).toString();
  const accountHref = ownerQueryString
    ? `/settings/account?${ownerQueryString}`
    : '/settings/account';

  const handleBack = () => {
    if (hierarchicalBackHref) {
      navigateWithTransitionType(hierarchicalBackHref, 'nav-back', (href) =>
        router.push(href),
      );
      return;
    }
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(homeHref);
  };

  /** Leaves the field; the text stays applied and the search icon says so. */
  const leaveSearch = useCallback(() => {
    filters?.onOpenChange(false);
    setSearchMode(false);
  }, [filters, setSearchMode]);

  /** Cancelar and Escape also drop the text. */
  const cancelSearch = () => {
    search?.onChange('');
    leaveSearch();
  };

  const openSearch = useCallback(() => {
    // iPhone only opens the keyboard when the focus happens inside the tap.
    flushSync(() => setSearchMode(true));
    searchInputRef.current?.focus();
  }, [setSearchMode]);

  const handleSearchChromeBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!searchMode) return;
    if (filters?.open) return;
    const next = event.relatedTarget;
    if (next instanceof Node && searchChromeRef.current?.contains(next)) {
      return;
    }
    window.setTimeout(() => {
      if (filters?.open) return;
      const active = document.activeElement;
      if (active && searchChromeRef.current?.contains(active)) return;
      leaveSearch();
    }, 0);
  };

  const overflowItems = overflow?.items ?? [];
  const hasOverflow = overflowItems.length > 0;
  const hasRichOverflow = overflowItems.some((item) => Boolean(item.description));
  const showActionsGroup = Boolean(createAction || filters || hasOverflow);
  const hideCreateOnMobile = createAction
    ? isDockCreateLabel(createAction.label)
    : false;

  const overflowMenu = hasOverflow ? (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={TOOLBAR_GLASS_GROUP_ITEM}
              aria-label="Más acciones"
            >
              <MoreHorizontal data-icon="inline-start" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Más</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className={
          hasRichOverflow
            ? 'w-[17.5rem]'
            : 'w-52'
        }
      >
        {overflowItems.map((item) =>
          hasRichOverflow ? (
            <DropdownMenuItem
              key={item.key}
              onClick={item.onClick}
              disabled={item.disabled}
              className={cn(
                GLASS_MENU_ITEM_CLASS,
                'cursor-pointer',
              )}
              variant={item.destructive ? 'destructive' : 'default'}
            >
              <span className={GLASS_MENU_ICON_PILL_CLASS} aria-hidden>
                {item.icon}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">
                  {item.label}
                </span>
                {item.description ? (
                  <span className="block text-xs text-muted-foreground">
                    {item.description}
                  </span>
                ) : null}
              </span>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              key={item.key}
              onClick={item.onClick}
              disabled={item.disabled}
              className="cursor-pointer"
              variant={item.destructive ? 'destructive' : 'default'}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  const actionsGroup = showActionsGroup ? (
    <div
      className={cn(
        TOOLBAR_GLASS_GROUP,
        hideCreateOnMobile && !filters && !hasOverflow && 'max-md:hidden',
      )}
      role="group"
      aria-label="Acciones"
    >
      {createAction && !createAction.onClick ? (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(TOOLBAR_GLASS_GROUP_ITEM, 'max-md:hidden')}
                  aria-label={createAction.label}
                >
                  <Plus data-icon="inline-start" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">{createAction.label}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            align="end"
            sideOffset={8}
            aria-label={createAction.label}
            className="w-[17.5rem]"
            // The form that opens takes the focus.
            onCloseAutoFocus={(event) => event.preventDefault()}
          >
            <QuickCaptureMenuItems />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : createAction ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                TOOLBAR_GLASS_GROUP_ITEM,
                hideCreateOnMobile && 'max-md:hidden',
              )}
              aria-label={createAction.label}
              onClick={createAction.onClick}
            >
              {createAction.icon ?? <Plus data-icon="inline-start" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{createAction.label}</TooltipContent>
        </Tooltip>
      ) : null}
      {createAction && (filters || hasOverflow) ? (
        <span
          className={cn(
            TOOLBAR_GLASS_GROUP_DIVIDER,
            hideCreateOnMobile && 'max-md:hidden',
          )}
          aria-hidden
        />
      ) : null}
      {filters ? (
        <ToolbarFiltersControl
          filters={filters}
          size="grouped"
          className={TOOLBAR_GLASS_GROUP_ITEM}
        />
      ) : null}
      {filters && hasOverflow ? (
        <span className={TOOLBAR_GLASS_GROUP_DIVIDER} aria-hidden />
      ) : null}
      {overflowMenu}
    </div>
  ) : null;

  const appliedSearch = search?.value.trim() ?? '';
  const idleSearchPill = search ? (
    isMobile ? (
      <ToolbarIconButton
        label={appliedSearch ? `Buscar. Aplicado: ${appliedSearch}` : (search.placeholder ?? 'Buscar')}
        onClick={openSearch}
        className={appliedSearch ? SEARCH_APPLIED_CLASS : undefined}
      >
        <Search data-icon="inline-start" />
      </ToolbarIconButton>
    ) : (
      <Button
        type="button"
        variant="ghost"
        className={cn(
          TOOLBAR_GLASS_SEARCH_PILL,
          'justify-start font-normal',
          appliedSearch && SEARCH_APPLIED_CLASS,
        )}
        aria-label={search.placeholder ?? 'Buscar'}
        onClick={openSearch}
        onFocus={openSearch}
      >
        <Search className="size-5 shrink-0" data-icon="inline-start" />
        <span className="truncate text-body">
          {appliedSearch || search.placeholder || 'Buscar'}
        </span>
      </Button>
    )
  ) : null;

  return (
    <div className="relative h-full w-full min-w-0 overflow-hidden">
      {/*
        Both panes are absolute inset-0 — use sync crossfade, not popLayout.
        popLayout briefly collapses the idle bar into a thin horizontal strip.
      */}
      <AnimatePresence initial={false}>
        {searchActive && search ? (
          <motion.div
            key="search-takeover"
            ref={searchChromeRef}
            role="search"
            className={cn('absolute inset-0 flex items-center gap-2', BAR_PADDING_CLASS)}
            onBlur={handleSearchChromeBlur}
            initial={
              reduceMotion ? { opacity: 1 } : { opacity: 0, x: 10 }
            }
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 6 }}
            transition={takeoverTransition}
          >
            <Button
              type="button"
              variant="ghost"
              className={TOOLBAR_GLASS_CANCEL}
              // Keep the focus in the field, or its blur closes the search first.
              onMouseDown={(event) => event.preventDefault()}
              onClick={cancelSearch}
            >
              Cancelar
            </Button>
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 z-10 size-5 -translate-y-1/2 text-foreground/80"
                aria-hidden
              />
              <Input
                ref={searchInputRef}
                placeholder={search.placeholder ?? 'Buscar'}
                value={search.value}
                onChange={(e) => search.onChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelSearch();
                  }
                }}
                className={cn(TOOLBAR_GLASS_FIELD, 'shadow-none')}
                aria-label={search.placeholder ?? 'Buscar'}
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            {filters ? (
              <ToolbarFiltersControl filters={filters} size="toolbar" />
            ) : null}
          </motion.div>
        ) : (
          <motion.div
            key="toolbar-idle"
            ref={idleBarRef}
            className={cn('absolute inset-0 flex items-center gap-2', BAR_PADDING_CLASS)}
            initial={
              reduceMotion ? { opacity: 1 } : { opacity: 0, x: -8 }
            }
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -6 }}
            transition={takeoverTransition}
          >
            <div
              ref={leftClusterRef}
              className="z-10 flex min-w-0 shrink-0 items-center gap-0.5"
            >
              {/* A detail page belongs to one owner: on phones Back takes the slot. */}
              {isMobile && showBack ? null : (
                <div className="flex min-w-0 md:mr-1.5">
                  <Suspense
                    fallback={<TeamSwitcherShell variant={isMobile ? 'compact' : 'header'} />}
                  >
                    <TeamSwitcher
                      variant={isMobile ? 'compact' : 'header'}
                      accountHref={accountHref}
                    />
                  </Suspense>
                </div>
              )}
              {leadingAction ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={TOOLBAR_GLASS_ICON}
                        asChild
                      >
                        <Link
                          href={leadingAction.href}
                          aria-label={leadingAction.label}
                        >
                          {leadingAction.icon ?? (
                            <Plus data-icon="inline-start" />
                          )}
                        </Link>
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {leadingAction.label}
                    </TooltipContent>
                  </Tooltip>
              ) : null}
              {!showBack ? null : (
                <>
                  <Separator
                    orientation="vertical"
                    className="mx-1.5 hidden shrink-0 bg-border/50 data-[orientation=vertical]:h-5 md:block dark:bg-white/15"
                  />
                  <ToolbarIconButton
                    label={
                      hierarchicalBackHref?.startsWith('/settings/metas')
                        ? 'Volver a metas'
                        : hierarchicalBackHref?.startsWith('/wallets')
                          ? 'Volver a billeteras'
                          : 'Atrás'
                    }
                    onClick={handleBack}
                  >
                    <ChevronLeft data-icon="inline-start" />
                  </ToolbarIconButton>
                </>
              )}
            </div>

            {/* Optical center between left chrome and right actions */}
            <div
              className="pointer-events-none absolute top-1/2 z-0 w-max -translate-x-1/2 -translate-y-1/2"
              style={titleStyle}
            >
              <div ref={titleRef} className="min-w-0 truncate text-center">
                <PageTitle />
              </div>
            </div>

            <div
              ref={rightClusterRef}
              className="z-10 ml-auto flex min-w-0 shrink-0 items-center justify-end gap-1.5 sm:gap-2"
            >
              {actionsGroup}
              {idleSearchPill}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
