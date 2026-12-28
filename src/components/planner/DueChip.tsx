import { StatusChip } from '@/components/glass/StatusChip';

/** "Vencido", or how many days are left. Shared by the three quincena lists. */
export const DueChip = ({
  daysLeft,
  showCountdown,
}: {
  /** Negative once the due date has passed. */
  daysLeft: number;
  /** Days left only help near the due date; "Vencido" always shows. */
  showCountdown: boolean;
}) => {
  if (daysLeft < 0) return <StatusChip tone="overdue">Vencido</StatusChip>;
  if (!showCountdown) return null;
  return (
    <StatusChip tone={daysLeft <= 7 ? 'pending' : 'neutral'} className="tabular-nums">
      {daysLeft === 0 ? 'Hoy' : daysLeft === 1 ? 'Mañana' : `En ${daysLeft} días`}
    </StatusChip>
  );
};
