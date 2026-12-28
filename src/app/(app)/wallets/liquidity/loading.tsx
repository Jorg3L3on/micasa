import { SkeletonExit } from '@/components/view-transition/SuspenseReveal';
import { LiquidityPageSkeleton } from '@/components/wallets/liquidity/liquidity-skeletons';

export default function Loading() {
  return (
    <SkeletonExit>
      <LiquidityPageSkeleton />
    </SkeletonExit>
  );
}
