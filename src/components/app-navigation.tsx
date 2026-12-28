'use client';

import { Suspense } from 'react';
import { AlertsChrome } from '@/components/AlertsBell';
import { FloatingNavRail } from '@/components/floating-nav-rail';
import { MoreSheet } from '@/components/more-sheet';
import { CreateHouseHost } from '@/components/team-switcher';

/** Desktop rail plus the sheets the phone chrome opens. */
export function AppNavigation() {
  return (
    <AlertsChrome>
      <FloatingNavRail />
      <Suspense fallback={null}>
        <MoreSheet />
        <CreateHouseHost />
      </Suspense>
    </AlertsChrome>
  );
}
