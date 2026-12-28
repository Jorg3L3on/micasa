'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ChevronRight, Moon, Settings, Sun } from 'lucide-react';

import { AlertsMoreRow } from '@/components/AlertsBell';
import { SETTINGS_HOME_HREF } from '@/components/settings/settings-nav';
import { MORE_ROW_CLASS, MoreRowBody } from '@/components/more-row';
import { useThemeToggle } from '@/components/motion/theme-toggle';
import { getOverflowDestinations } from '@/components/nav-destinations';
import { hrefWithOwnerQuery, useNavOwnerQuery } from '@/components/nav-pill';
import { OVERLAY_GROUPED_CARD_CLASS } from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { TeamSwitcher } from '@/components/team-switcher';
import { useAppShell } from '@/context/app-shell-context';
import { cn } from '@/lib/utils';

const ThemeRow = () => {
  const { isDark, toggle } = useThemeToggle({ variant: 'circle', start: 'bottom-up' });
  return (
    <button
      type="button"
      className={MORE_ROW_CLASS}
      onClick={toggle}
      aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
    >
      <MoreRowBody
        icon={isDark ? Moon : Sun}
        label="Tema"
        trailing={
          <span className="text-body font-normal text-muted-foreground">
            {isDark ? 'Oscuro' : 'Claro'}
          </span>
        }
      />
    </button>
  );
};

/** Phone sheet: context, the destinations that are not in the dock, alerts and theme. */
export const MoreSheet = () => {
  const { moreOpen, setMoreOpen } = useAppShell();
  const pathname = usePathname();
  const searchKey = useSearchParams().toString();
  const ownerQuery = useNavOwnerQuery();

  // Another page or another owner: the sheet did its job.
  useEffect(() => {
    setMoreOpen(false);
  }, [pathname, searchKey, setMoreOpen]);

  const shortcuts = getOverflowDestinations().map((destination) => ({
    id: destination.id,
    title: destination.title,
    href: destination.getHref(),
    icon: destination.icon,
    active: destination.isActive(pathname),
  }));
  const destinations = [
    ...shortcuts,
    {
      id: 'settings',
      title: 'Configuración',
      href: SETTINGS_HOME_HREF,
      icon: Settings,
      // Metas and Presupuestos live under /settings but have their own row.
      active: pathname.startsWith(SETTINGS_HOME_HREF) && !shortcuts.some((item) => item.active),
    },
  ];

  return (
    <ResponsiveOverlay
      open={moreOpen}
      onOpenChange={setMoreOpen}
      title="Más"
      description="Contexto, otras páginas, alertas y tema."
      dismissLabel="Cerrar"
    >
      <div className="flex flex-col gap-3">
        <TeamSwitcher variant="card" />
        <nav aria-label="Más páginas" className={OVERLAY_GROUPED_CARD_CLASS}>
          {destinations.map((item) => (
            <Link
              key={item.id}
              href={hrefWithOwnerQuery(item.href, ownerQuery)}
              aria-current={item.active ? 'page' : undefined}
              // Closing by route change misses a tap on the page already open.
              onClick={() => setMoreOpen(false)}
              className={cn(MORE_ROW_CLASS, item.active && 'bg-primary/10')}
            >
              <MoreRowBody
                icon={item.icon}
                label={item.title}
                trailing={
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
                }
              />
            </Link>
          ))}
        </nav>
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <AlertsMoreRow />
          <ThemeRow />
        </div>
      </div>
    </ResponsiveOverlay>
  );
};
