'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/admin', label: 'Usuarios' },
  { href: '/admin/audit', label: 'Auditoría' },
] as const;

const LINK_CLASS =
  'inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none';

/** Audit is its own page; everything else under /admin belongs to Usuarios. */
const isCurrent = (pathname: string, href: string): boolean => {
  const inAudit = pathname.startsWith('/admin/audit');
  return href === '/admin/audit' ? inAudit : !inAudit;
};

export function AdminNav({ appHref }: { appHref: string }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Administración" className="flex items-center gap-1">
      {LINKS.map((link) => {
        const current = isCurrent(pathname, link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={current ? 'page' : undefined}
            className={cn(
              LINK_CLASS,
              current
                ? 'bg-primary/15 text-foreground'
                : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
            )}
          >
            {link.label}
          </Link>
        );
      })}
      <Link
        href={appHref}
        aria-label="Volver a la app"
        className={cn(
          LINK_CLASS,
          'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
        )}
      >
        <span className="sm:hidden">App</span>
        <span className="hidden sm:inline">Volver a la app</span>
      </Link>
    </nav>
  );
}
