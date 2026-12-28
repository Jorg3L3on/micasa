'use client';

import { useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FilterChip } from '@/components/filter-chip';
import { useFinanceContext } from '@/context/finance-context';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import {
  SETTINGS_NAV_ITEMS,
  SETTINGS_NAV_SECTIONS,
  filterSettingsNavItems,
  isSettingsNavItemActive,
  withSettingsOwnerQuery,
} from '@/components/settings/settings-nav';

export function SettingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { context } = useFinanceContext();
  const isHouseContext = context.type === 'house';
  const items = filterSettingsNavItems(SETTINGS_NAV_ITEMS, isHouseContext);
  const chipRowRef = useRef<HTMLDivElement>(null);
  const hasScrolledRef = useRef(false);

  // Phones: keep the active chip in view, centred when the row allows it.
  // Jump on first paint and when the row changes size (rotation, fonts); glide
  // on later route changes unless reduced motion.
  useLayoutEffect(() => {
    const row = chipRowRef.current;
    if (!row) return;

    const centreActiveChip = (animate: boolean) => {
      const chip = row.querySelector<HTMLElement>('[aria-current="page"]');
      if (!chip) return;
      const rowRect = row.getBoundingClientRect();
      const chipRect = chip.getBoundingClientRect();
      const maxLeft = row.scrollWidth - row.clientWidth;
      const target =
        row.scrollLeft +
        (chipRect.left - rowRect.left) -
        (rowRect.width - chipRect.width) / 2;
      const left = Math.max(0, Math.min(maxLeft, Math.round(target)));
      // Also when it is already there: a glide to another chip may be pending.
      row.scrollTo({ left, behavior: animate ? 'smooth' : 'auto' });
    };

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    centreActiveChip(hasScrolledRef.current && !reduceMotion);
    hasScrolledRef.current = true;

    let width = row.clientWidth;
    const observer = new ResizeObserver(() => {
      if (row.clientWidth === width) return;
      width = row.clientWidth;
      centreActiveChip(false);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [pathname, isHouseContext]);

  return (
    <div className="space-y-5">
      {/* Mobile: horizontal chips */}
      <div className="relative lg:hidden">
        <div
          ref={chipRowRef}
          className="-mx-1 flex gap-2 overflow-x-auto scrollbar-hide px-4 py-1 [mask-image:linear-gradient(to_right,transparent,black_1rem,black_calc(100%-1rem),transparent)]"
          role="navigation"
          aria-label="Secciones de configuración"
        >
          {items.map((item) => {
            const active = isSettingsNavItemActive(pathname, item);

            if (item.disabled) {
              return (
                <Tooltip key={item.label}>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <FilterChip selected={false} className="pointer-events-none opacity-60">
                        {item.label}
                      </FilterChip>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>Próximamente</p>
                  </TooltipContent>
                </Tooltip>
              );
            }

            return (
              <FilterChip
                key={item.href}
                href={withSettingsOwnerQuery(item.href!, context)}
                selected={active}
              >
                {item.label}
              </FilterChip>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:gap-8">
        {/* Desktop: sectioned side nav */}
        <nav
          className="hidden w-56 shrink-0 lg:block"
          aria-label="Secciones de configuración"
        >
          <div className="space-y-5">
            {SETTINGS_NAV_SECTIONS.map((section) => {
              const sectionItems = items.filter(
                (item) => item.section === section.id,
              );
              if (sectionItems.length === 0) return null;

              return (
                <div key={section.id} className="space-y-1">
                  <p className="px-2 eyebrow text-muted-foreground">
                    {section.label}
                  </p>
                  <ul className="space-y-0.5">
                    {sectionItems.map((item) => {
                      const Icon = item.icon;
                      const active = isSettingsNavItemActive(pathname, item);
                      const itemClass = cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors',
                        active
                          ? 'bg-muted font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                        item.disabled && 'opacity-60 pointer-events-none',
                      );

                      if (item.disabled) {
                        return (
                          <li key={item.label}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className={itemClass} aria-disabled>
                                  <Icon className="size-4 shrink-0" />
                                  {item.label}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="right">
                                <p>Próximamente</p>
                              </TooltipContent>
                            </Tooltip>
                          </li>
                        );
                      }

                      return (
                        <li key={item.href}>
                          <Link
                            href={withSettingsOwnerQuery(item.href!, context)}
                            className={itemClass}
                            aria-current={active ? 'page' : undefined}
                          >
                            <Icon className="size-4 shrink-0" />
                            {item.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </nav>

        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
