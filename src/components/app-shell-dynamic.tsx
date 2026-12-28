'use client';

import dynamic from 'next/dynamic';

import PageTitle from '@/components/PageTitle';
import { MOBILE_DOCK_SHELL_CLASS } from '@/components/toolbar-glass';
import { DOCK_FLOAT_PADDING_CLASS } from '@/lib/ui/dock-clearance';
import { cn } from '@/lib/utils';

const HEADER_BONE_CLASS =
  'shrink-0 animate-pulse rounded-full border border-black/[0.06] bg-foreground/[0.05] dark:border-white/10';

const HeaderToolbarClient = dynamic(
  () => import('@/components/app-header-toolbar'),
  {
    ssr: false,
    // The server already knows the title; only the buttons wait for the client.
    loading: () => (
      <div className="grid h-full w-full min-w-0 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-2 pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:px-5">
        <div className={cn(HEADER_BONE_CLASS, 'size-11 md:h-10 md:w-40')} aria-hidden />
        <div className="min-w-0 truncate text-center">
          <PageTitle />
        </div>
        <div className="flex justify-self-end" aria-hidden>
          <div className={cn(HEADER_BONE_CLASS, 'size-11 sm:size-10')} />
        </div>
      </div>
    ),
  },
);

const DockPlaceholder = () => (
  <div
    aria-hidden
    className={cn(
      'pointer-events-none fixed inset-x-0 bottom-0 z-50 px-3 rail:hidden',
      DOCK_FLOAT_PADDING_CLASS,
    )}
  >
    <div className="mx-auto max-w-lg">
      <div className={MOBILE_DOCK_SHELL_CLASS} />
    </div>
  </div>
);

const MobileBottomDockClient = dynamic(
  () =>
    import('@/components/mobile-bottom-dock').then((mod) => ({
      default: mod.MobileBottomDock,
    })),
  { ssr: false, loading: DockPlaceholder },
);

export function AppHeaderToolbarDynamic() {
  return <HeaderToolbarClient />;
}

export function MobileBottomDockDynamic() {
  return <MobileBottomDockClient />;
}
