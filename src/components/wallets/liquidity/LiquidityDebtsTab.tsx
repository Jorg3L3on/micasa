'use client';

import { LiquidityAccountsToday } from '@/components/wallets/liquidity/LiquidityAccountsToday';
import { MONTHLY_PANEL_MAIN_COLUMN_CLASS } from '@/components/monthly/MonthlyPanelLayout';

type LiquidityDebtsTabProps = {
  /** From the projection; the tab works without it. */
  fundingTotal?: number;
  onReload: () => void;
  /** Bumped after a pull-to-refresh so the accounts reload too. */
  refreshToken?: number;
};

/** Análisis → Deudas: every card and loan as of today, with what is owed and what is free. */
export const LiquidityDebtsTab = ({
  fundingTotal,
  onReload,
  refreshToken = 0,
}: LiquidityDebtsTabProps) => (
  <div className={MONTHLY_PANEL_MAIN_COLUMN_CLASS}>
    <LiquidityAccountsToday
      fundingTotal={fundingTotal}
      onChanged={onReload}
      refreshToken={refreshToken}
    />
  </div>
);
