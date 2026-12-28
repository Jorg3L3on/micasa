import { LiquidityWorkspace } from '@/components/wallets/liquidity/LiquidityWorkspace';

/** Same as Billeteras: the page holds no data, LiquidityWorkspace reads it in the browser. */
export const unstable_dynamicStaleTime = 300;

export default function LiquidityPage() {
  return (
    <div className="pb-2">
      <LiquidityWorkspace />
    </div>
  );
}
