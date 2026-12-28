import { SkeletonExit } from '@/components/view-transition/SuspenseReveal';
import { GoalCardsSkeleton } from '@/components/wallets/GoalSkeletons';

export default function Loading() {
  return (
    <SkeletonExit>
      <GoalCardsSkeleton />
    </SkeletonExit>
  );
}
