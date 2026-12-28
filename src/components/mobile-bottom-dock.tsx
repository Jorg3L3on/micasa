'use client';

import {
  Suspense,
  useCallback,
  useId,
  useState,
} from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { motion, useReducedMotion, type Transition } from 'framer-motion';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  MoreHorizontal,
  Plus,
  type LucideIcon,
} from 'lucide-react';

import { getDockDestinations } from '@/components/nav-destinations';
import { useOptionalQuickCapture } from '@/components/quick-capture/QuickCaptureHost';
import {
  GLASS_MENU_ICON_PILL_CLASS,
  GLASS_MENU_ITEM_CLASS,
  MOBILE_DOCK_SHELL_CLASS,
  TOOLBAR_GLASS_ICON,
} from '@/components/toolbar-glass';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAppShell } from '@/context/app-shell-context';
import { DOCK_FLOAT_PADDING_CLASS } from '@/lib/ui/dock-clearance';
import { cn } from '@/lib/utils';

const PILL_SPRING: Transition = {
  type: 'spring',
  stiffness: 360,
  damping: 32,
  mass: 0.6,
};

type DockTab = {
  title: string;
  href: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
};

const getDockTabs = (): DockTab[] =>
  getDockDestinations().map((destination) => ({
    title: destination.dockTitle ?? destination.title,
    href: destination.getHref(),
    icon: destination.icon,
    isActive: destination.isActive,
  }));

const DOCK_ITEM_ACTIVE_CLASS = 'text-foreground';
const DOCK_ITEM_IDLE_CLASS = 'text-muted-foreground hover:text-foreground';

const hrefWithOwnerParams = (url: string, queryString: string) =>
  queryString ? `${url}?${queryString}` : url;

type DockTabLinkProps = {
  title: string;
  href: string;
  icon: LucideIcon;
  active: boolean;
  layoutId: string;
  reduceMotion: boolean | null;
};

const DockTabLink = ({
  title,
  href,
  icon: Icon,
  active,
  layoutId,
  reduceMotion,
}: DockTabLinkProps) => {
  return (
    <motion.div
      className="relative isolate flex min-w-0 flex-1"
      whileTap={reduceMotion ? undefined : { scale: 0.92 }}
    >
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        aria-label={title}
        className={cn(
          'relative z-0 flex h-14 min-h-11 w-full min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-caption font-medium transition-colors',
          active ? DOCK_ITEM_ACTIVE_CLASS : DOCK_ITEM_IDLE_CLASS,
        )}
      >
        {active ? (
          <motion.span
            layoutId={layoutId}
            className="absolute inset-1 -z-10 rounded-full liquid-glass liquid-glass-pill"
            transition={reduceMotion ? { duration: 0 } : PILL_SPRING}
            aria-hidden
          />
        ) : null}
        <Icon className="h-5 w-5 shrink-0" aria-hidden />
        <span
          className={cn(
            'max-w-full text-center leading-none tracking-tight transition-opacity',
            active ? 'opacity-100' : 'opacity-60',
          )}
        >
          {title}
        </span>
      </Link>
    </motion.div>
  );
};

const DockMenuItem = ({
  icon: Icon,
  title,
  hint,
  onSelect,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  onSelect: () => void;
}) => (
  <DropdownMenuItem className={GLASS_MENU_ITEM_CLASS} onSelect={onSelect}>
    <span className={GLASS_MENU_ICON_PILL_CLASS} aria-hidden>
      <Icon />
    </span>
    <span className="min-w-0">
      <span className="block text-sm font-semibold">{title}</span>
      <span className="block text-xs text-muted-foreground">{hint}</span>
    </span>
  </DropdownMenuItem>
);

function MobileBottomDockInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { setMoreOpen } = useAppShell();
  const quickCapture = useOptionalQuickCapture();
  const reduceMotion = useReducedMotion();
  const pillLayoutId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPathname, setMenuPathname] = useState(pathname);
  if (menuPathname !== pathname) {
    setMenuPathname(pathname);
    setMenuOpen(false);
  }

  const ownerParams = new URLSearchParams();
  const ownerType = searchParams.get('ownerType');
  const ownerId = searchParams.get('ownerId');
  if (ownerType) ownerParams.set('ownerType', ownerType);
  if (ownerId) ownerParams.set('ownerId', ownerId);
  const queryString = ownerParams.toString();

  const tabs = getDockTabs();
  const activeTab = tabs.find((tab) => tab.isActive(pathname));
  const moreActive = !activeTab;

  const handleOpenMore = useCallback(() => {
    setMoreOpen(true);
  }, [setMoreOpen]);

  return (
    <nav
      aria-label="Navegación principal"
      data-testid="mobile-bottom-dock"
      className={cn(
        'pointer-events-none fixed inset-x-0 bottom-0 z-50 pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] rail:hidden',
        DOCK_FLOAT_PADDING_CLASS,
      )}
    >
      <div className="pointer-events-auto relative mx-auto max-w-lg">
        <div className={MOBILE_DOCK_SHELL_CLASS}>
          <DockTabLink
            title={tabs[0].title}
            href={hrefWithOwnerParams(tabs[0].href, queryString)}
            icon={tabs[0].icon}
            active={tabs[0].isActive(pathname)}
            layoutId={pillLayoutId}
            reduceMotion={reduceMotion}
          />
          <DockTabLink
            title={tabs[1].title}
            href={hrefWithOwnerParams(tabs[1].href, queryString)}
            icon={tabs[1].icon}
            active={tabs[1].isActive(pathname)}
            layoutId={pillLayoutId}
            reduceMotion={reduceMotion}
          />

          <div className="relative flex min-w-0 flex-1 items-center justify-center">
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <motion.button
                  type="button"
                  aria-label="Agregar gasto o ingreso"
                  whileTap={reduceMotion ? undefined : { scale: 0.9 }}
                  className={cn(
                    TOOLBAR_GLASS_ICON,
                    'flex size-12 items-center justify-center active:scale-100 sm:size-12',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  )}
                >
                  <motion.span
                    animate={{ rotate: menuOpen ? 45 : 0 }}
                    transition={reduceMotion ? { duration: 0 } : PILL_SPRING}
                    className="flex"
                  >
                    <Plus className="size-6" aria-hidden />
                  </motion.span>
                </motion.button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="center"
                sideOffset={18}
                aria-label="Agregar gasto o ingreso"
                className="w-[17.5rem]"
                // The form that opens takes the focus.
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                <DockMenuItem
                  icon={ArrowDownCircle}
                  title="Gasto"
                  hint="Planear o marcar como pagado"
                  onSelect={() => quickCapture?.openExpense()}
                />
                <DockMenuItem
                  icon={ArrowUpCircle}
                  title="Ingreso"
                  hint="Una sola vez"
                  onSelect={() => quickCapture?.openIncome()}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <DockTabLink
            title={tabs[2].title}
            href={hrefWithOwnerParams(tabs[2].href, queryString)}
            icon={tabs[2].icon}
            active={tabs[2].isActive(pathname)}
            layoutId={pillLayoutId}
            reduceMotion={reduceMotion}
          />

          <motion.div
            className="relative isolate flex min-w-0 flex-1"
            whileTap={reduceMotion ? undefined : { scale: 0.92 }}
          >
            <button
              type="button"
              aria-label="Más opciones de navegación"
              onClick={handleOpenMore}
              className={cn(
                'relative z-0 flex h-14 min-h-11 w-full min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-caption font-medium transition-colors',
                moreActive ? DOCK_ITEM_ACTIVE_CLASS : DOCK_ITEM_IDLE_CLASS,
              )}
            >
              {moreActive ? (
                <motion.span
                  layoutId={pillLayoutId}
                  className="absolute inset-1 -z-10 rounded-full liquid-glass liquid-glass-pill"
                  transition={reduceMotion ? { duration: 0 } : PILL_SPRING}
                  aria-hidden
                />
              ) : null}
              <MoreHorizontal className="h-5 w-5 shrink-0" aria-hidden />
              <span
                className={cn(
                  'max-w-full text-center leading-none tracking-tight transition-opacity',
                  moreActive ? 'opacity-100' : 'opacity-60',
                )}
              >
                Más
              </span>
            </button>
          </motion.div>
        </div>
      </div>
    </nav>
  );
}

export function MobileBottomDock() {
  return (
    <Suspense fallback={null}>
      <MobileBottomDockInner />
    </Suspense>
  );
}
