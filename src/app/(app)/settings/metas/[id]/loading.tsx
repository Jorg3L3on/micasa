import { SkeletonExit } from '@/components/view-transition/SuspenseReveal';
import { GoalDetailSkeleton } from '@/components/wallets/GoalSkeletons';

export default function Loading() {
  return (
    <SkeletonExit>
      <GoalDetailSkeleton />
    </SkeletonExit>
  );
}
