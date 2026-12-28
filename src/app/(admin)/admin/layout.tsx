import { notFound, redirect } from 'next/navigation';
import { Shield } from 'lucide-react';
import { AdminNav } from '@/components/admin/AdminNav';
import { AppAtmosphere } from '@/components/app-atmosphere';
import { MONTHLY_ICON_PILL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { auth } from '@/lib/auth';
import { documentTitle } from '@/lib/document-title';
import { getCurrentMonthlyPanelHref } from '@/lib/fortnight-calendar';
import { requireAdmin } from '@/lib/server/require-admin';

export const metadata = documentTitle('Admin', {
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
});

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/login');
  }

  const admin = await requireAdmin();
  if (!admin) {
    notFound();
  }

  return (
    <div className="relative min-h-svh bg-background">
      <AppAtmosphere />
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 pt-[env(safe-area-inset-top)] shadow-sm backdrop-blur-xl dark:border-white/[0.1] dark:bg-background/55 dark:shadow-panel">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={MONTHLY_ICON_PILL_CLASS} aria-hidden>
              <Shield className="size-4" />
            </span>
            <span className="hidden text-sm font-semibold sm:inline">Admin</span>
            <span className="hidden max-w-[220px] truncate text-xs text-muted-foreground md:inline">
              {admin.email}
            </span>
          </div>
          <AdminNav appHref={getCurrentMonthlyPanelHref()} />
        </div>
      </header>
      <main className="relative z-10 mx-auto max-w-5xl px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {children}
      </main>
    </div>
  );
}
