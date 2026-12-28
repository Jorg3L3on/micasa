'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { useFinanceContext } from '@/context/finance-context';
import { cn } from '@/lib/utils';
import {
  SETTINGS_HOME_HREF,
  SETTINGS_NAV_ITEMS,
  SETTINGS_NAV_SECTIONS,
  filterSettingsNavItems,
  isSettingsNavItemActive,
  isSettingsSectionRoot,
  withSettingsOwnerQuery,
} from '@/components/settings/settings-nav';

/**
 * Desktop: sectioned side nav. Phones: each section is a page of the
 * `/settings` list, with a link back to it.
 */
export function SettingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { context } = useFinanceContext();
  const items = filterSettingsNavItems(SETTINGS_NAV_ITEMS, context.type === 'house');

  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:gap-8">
      {isSettingsSectionRoot(pathname) ? (
        <Link
          href={withSettingsOwnerQuery(SETTINGS_HOME_HREF, context)}
          className="-my-1 inline-flex min-h-11 items-center gap-1 self-start rounded-xl pr-3 text-sm font-medium text-primary-text outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:hidden"
        >
          <ChevronLeft className="size-4 shrink-0" aria-hidden />
          Configuración
        </Link>
      ) : null}

      <nav className="hidden w-56 shrink-0 lg:block" aria-label="Secciones de configuración">
        <div className="space-y-5">
          {SETTINGS_NAV_SECTIONS.map((section) => (
            <div key={section.id} className="space-y-1">
              <p className="px-2 eyebrow text-muted-foreground">{section.label}</p>
              <ul className="space-y-0.5">
                {items
                  .filter((item) => item.section === section.id)
                  .map((item) => {
                    const Icon = item.icon;
                    const active = isSettingsNavItemActive(pathname, item);
                    return (
                      <li key={item.href}>
                        <Link
                          href={withSettingsOwnerQuery(item.href, context)}
                          className={cn(
                            'flex min-h-9 w-full items-center gap-2 rounded-xl px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:min-h-11',
                            active
                              ? 'bg-muted font-medium text-foreground'
                              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          )}
                          aria-current={active ? 'page' : undefined}
                        >
                          <Icon className="size-4 shrink-0" aria-hidden />
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
