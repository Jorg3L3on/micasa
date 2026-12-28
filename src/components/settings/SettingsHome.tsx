'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { MORE_ROW_CLASS, MoreRowBody } from '@/components/more-row';
import {
  SETTINGS_NAV_ITEMS,
  SETTINGS_NAV_SECTIONS,
  filterSettingsNavItems,
  withSettingsOwnerQuery,
} from '@/components/settings/settings-nav';
import { useFinanceContext } from '@/context/finance-context';

/** Same breakpoint as the side nav of `SettingsShell` (`lg`). */
const SIDE_NAV_QUERY = '(min-width: 1024px)';

/** `/settings` on phones: every section in one grouped list. Desktop opens Cuenta. */
export function SettingsHome() {
  const router = useRouter();
  const { context } = useFinanceContext();
  const items = filterSettingsNavItems(SETTINGS_NAV_ITEMS, context.type === 'house');
  const accountHref = withSettingsOwnerQuery('/settings/account', context);

  useEffect(() => {
    const media = window.matchMedia(SIDE_NAV_QUERY);
    const openAccount = () => {
      if (media.matches) router.replace(accountHref);
    };
    openAccount();
    media.addEventListener('change', openAccount);
    return () => media.removeEventListener('change', openAccount);
  }, [router, accountHref]);

  return (
    <>
      <nav className="space-y-5 lg:hidden" aria-label="Secciones de configuración">
        {SETTINGS_NAV_SECTIONS.map((section) => (
          <section key={section.id} className="space-y-2" aria-labelledby={`settings-${section.id}`}>
            <h2 id={`settings-${section.id}`} className="px-3 eyebrow text-muted-foreground">
              {section.label}
            </h2>
            <GlassCard as="div" flush>
              <ul className="divide-y divide-border/40">
                {items
                  .filter((item) => item.section === section.id)
                  .map((item) => (
                    <li key={item.href}>
                      <Link href={withSettingsOwnerQuery(item.href, context)} className={MORE_ROW_CLASS}>
                        <MoreRowBody
                          icon={item.icon}
                          label={item.label}
                          trailing={
                            <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
                          }
                        />
                      </Link>
                    </li>
                  ))}
              </ul>
            </GlassCard>
          </section>
        ))}
      </nav>
      <div className="hidden lg:block">
        <PanelCardSkeleton />
      </div>
    </>
  );
}
