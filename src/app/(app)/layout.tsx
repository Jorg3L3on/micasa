import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';
import {
  AppHeaderToolbarDynamic,
  MobileBottomDockDynamic,
} from '@/components/app-shell-dynamic';
import { AppNavigation } from '@/components/app-navigation';
import { AppToolbarShell } from '@/components/app-toolbar-shell';
import { AppTooltipProvider } from '@/components/AppTooltipProvider';
import { AppAtmosphere } from '@/components/app-atmosphere';
import { ContentEnter } from '@/components/view-transition/SuspenseReveal';
import { QuickCaptureHost } from '@/components/quick-capture/QuickCaptureHost';
import { PwaLifecycle } from '@/components/pwa/PwaLifecycle';
import AppLoading from './loading';
import { SessionProvider } from '@/components/session-provider';
import { AppShellProvider } from '@/context/app-shell-context';
import { FinanceProvider } from '@/context/finance-context';
import { DOCK_CLEARANCE_PADDING_MOBILE_CLASS } from '@/lib/ui/dock-clearance';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect('/login');
  }

  const userId = Number(session.user.id);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { onboarding_completed: true },
  });

  if (!user?.onboarding_completed) {
    redirect('/onboarding');
  }

  return (
    <SessionProvider session={session}>
      <FinanceProvider>
        <AppTooltipProvider>
          <AppToolbarShell>
            <AppShellProvider>
              <AppNavigation />
              <main className="relative flex min-h-svh w-full min-w-0 flex-col bg-background dark:bg-transparent">
                <QuickCaptureHost>
                  <PwaLifecycle />
                  <AppAtmosphere />
                  <header
                    data-app-chrome
                    className="sticky top-0 z-50 h-[calc(4rem+env(safe-area-inset-top))] min-w-0 shrink-0 border-b border-border/80 bg-background/85 pt-[env(safe-area-inset-top)] shadow-sm backdrop-blur-xl dark:border-white/[0.1] dark:bg-background/55 dark:shadow-panel dark:backdrop-saturate-120"
                    style={{ viewTransitionName: 'app-header' }}
                  >
                    {/* Translucent iOS status bar text is white: keep it legible in light mode. */}
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 top-0 h-[env(safe-area-inset-top)] bg-chrome-ink dark:hidden"
                    />
                    <AppHeaderToolbarDynamic />
                  </header>
                  <div
                    className={`relative z-10 flex min-w-0 flex-1 flex-col gap-4 bg-background p-6 pr-[max(1.5rem,env(safe-area-inset-right))] pl-[max(1.5rem,env(safe-area-inset-left))] rail:pl-[calc(4.75rem+env(safe-area-inset-left))] dark:bg-transparent ${DOCK_CLEARANCE_PADDING_MOBILE_CLASS}`}
                  >
                    <div className="container mx-auto min-w-0 overflow-x-clip">
                      <Suspense fallback={<AppLoading />}>
                        <ContentEnter>{children}</ContentEnter>
                      </Suspense>
                    </div>
                  </div>
                  <MobileBottomDockDynamic />
                </QuickCaptureHost>
              </main>
            </AppShellProvider>
          </AppToolbarShell>
        </AppTooltipProvider>
      </FinanceProvider>
    </SessionProvider>
  );
}
