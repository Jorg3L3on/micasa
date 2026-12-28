import { FortnightProgressTrack } from '@/components/monthly/MonthlyChromeHeader';

/** Share of the income already committed; red once the fixed costs pass it. */
export const CommittedBar = ({
  percent,
  negative,
  label,
}: {
  percent: number;
  negative: boolean;
  label: string;
}) =>
  negative ? (
    <div className="flex h-2.5 items-center">
      <div
        className="h-1.5 w-full rounded-full bg-status-expense"
        role="progressbar"
        aria-valuenow={100}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label}, más de lo que cobras`}
      />
    </div>
  ) : (
    <FortnightProgressTrack percent={percent} tone="complete" label={label} />
  );
