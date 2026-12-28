import { SkeletonExit } from '@/components/view-transition/SuspenseReveal';
import { BudgetsPageSkeleton } from '@/components/BudgetSkeletons';

export default function Loading() {
  return (
    <SkeletonExit>
      <BudgetsPageSkeleton />
    </SkeletonExit>
  );
}
