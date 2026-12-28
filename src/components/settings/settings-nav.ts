import {
  BadgeCheck,
  ClipboardList,
  FolderTree,
  Goal,
  History,
  PiggyBank,
  Plug,
  TrendingUp,
  Users,
  type LucideIcon,
} from 'lucide-react';

export const SETTINGS_HOME_HREF = '/settings';

export type SettingsNavSection = 'cuenta' | 'catalogos' | 'automatizaciones';

export type SettingsNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  section: SettingsNavSection;
  /** Match path prefix for active state (defaults to href). */
  matchPrefix?: string;
  houseOnly?: boolean;
};

export const SETTINGS_NAV_SECTIONS: {
  id: SettingsNavSection;
  label: string;
}[] = [
  { id: 'cuenta', label: 'Cuenta' },
  { id: 'automatizaciones', label: 'Automatizaciones' },
  { id: 'catalogos', label: 'Catálogos' },
];

export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    href: '/settings/account',
    label: 'Cuenta',
    icon: BadgeCheck,
    section: 'cuenta',
  },
  {
    href: '/settings/house-users',
    label: 'Miembros',
    icon: Users,
    section: 'cuenta',
    houseOnly: true,
  },
  {
    href: '/settings/connections',
    label: 'Conexiones',
    icon: Plug,
    section: 'cuenta',
  },
  {
    href: '/settings/activity',
    label: 'Actividad',
    icon: History,
    section: 'cuenta',
  },
  {
    href: '/settings/expense-templates',
    label: 'Gastos programados',
    icon: ClipboardList,
    section: 'automatizaciones',
    matchPrefix: '/settings/expense-templates',
  },
  {
    href: '/settings/income-templates',
    label: 'Ingresos programados',
    icon: TrendingUp,
    section: 'automatizaciones',
    matchPrefix: '/settings/income-templates',
  },
  {
    href: '/settings/categories',
    label: 'Categorías',
    icon: FolderTree,
    section: 'catalogos',
  },
  {
    href: '/settings/budgets',
    label: 'Presupuestos',
    icon: PiggyBank,
    section: 'catalogos',
    matchPrefix: '/settings/budgets',
  },
  {
    href: '/settings/metas',
    label: 'Metas',
    icon: Goal,
    section: 'catalogos',
    matchPrefix: '/settings/metas',
  },
];

export function withSettingsOwnerQuery(
  href: string,
  context: { type: string; id: number },
): string {
  if (context.id <= 0) return href;
  const params = new URLSearchParams({
    ownerType: context.type,
    ownerId: String(context.id),
  });
  return `${href}?${params.toString()}`;
}

export function filterSettingsNavItems(
  items: SettingsNavItem[],
  isHouseContext: boolean,
): SettingsNavItem[] {
  return items.filter((item) => !item.houseOnly || isHouseContext);
}

/** `/settings/<section>`: the pages the phone reaches from the settings list. */
export const isSettingsSectionRoot = (pathname: string): boolean =>
  /^\/settings\/[^/]+\/?$/.test(pathname);

export function isSettingsNavItemActive(
  pathname: string,
  item: SettingsNavItem,
): boolean {
  const prefix = item.matchPrefix ?? item.href;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
