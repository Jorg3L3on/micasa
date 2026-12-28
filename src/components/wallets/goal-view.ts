import { Archive, Check, Clock, Target, type LucideIcon } from 'lucide-react';
import type { ChipTone } from '@/components/glass/StatusChip';
import { computeGoalMetrics } from '@/lib/finance/goal-metrics';
import { formatDisplayDate } from '@/lib/calendar-dates';
import { formatCurrency } from '@/lib/utils';

/** Goal fields shared by the list and the detail answers of the API. */
export type GoalWallet = {
  id: number;
  name: string;
  amount: number;
  active: boolean;
  provider_icon_key?: string | null;
  goal_amount?: number | null;
  goal_due_date?: string | null;
  created_at?: string | Date | null;
  assignee_user_id?: number | null;
};

export type GoalState = 'active' | 'reached' | 'overdue' | 'archived';

const STATE_LOOK: Record<GoalState, { tone: ChipTone; icon: LucideIcon; chip: string | null }> = {
  active: { tone: 'info', icon: Target, chip: null },
  reached: { tone: 'success', icon: Check, chip: 'Completada' },
  // The due date line already says it expired.
  overdue: { tone: 'overdue', icon: Clock, chip: null },
  archived: { tone: 'neutral', icon: Archive, chip: 'Archivada' },
};

const dueTextFor = (
  state: GoalState,
  dueDate: string | null | undefined,
  daysLeft: number,
): string => {
  if (!dueDate) return 'Sin fecha límite';
  const date = formatDisplayDate(dueDate);
  if (state === 'overdue') return `Venció el ${date}`;
  if (state !== 'active') return date;
  if (daysLeft === 0) return 'Vence hoy';
  if (daysLeft === 1) return 'Vence mañana';
  return `${date} · ${daysLeft} días`;
};

/** What the goal card and the goal page say about a goal. */
export const goalView = (goal: GoalWallet, today?: string) => {
  const metrics = computeGoalMetrics({
    amount: goal.amount,
    goal_amount: goal.goal_amount,
    goal_due_date: goal.goal_due_date,
    created_at: goal.created_at,
    active: goal.active,
    today,
  });
  const { goalAmount, remaining, status } = metrics;
  // `status` waits for the due date; on screen a goal is done once the money is there.
  const isReached = goalAmount > 0 && goal.amount >= goalAmount;
  const state: GoalState =
    status === 'archived'
      ? 'archived'
      : isReached || status === 'achieved'
        ? 'reached'
        : status === 'overdue'
          ? 'overdue'
          : 'active';

  return {
    state,
    ...STATE_LOOK[state],
    goalAmount,
    /** Rounded down: 99.6% saved is not 100%. */
    percent: Math.floor(metrics.savedProgress * 100),
    remainingText: isReached
      ? 'Meta alcanzada'
      : goalAmount > 0
        ? `Faltan ${formatCurrency(remaining)}`
        : 'Sin monto objetivo',
    dueText: dueTextFor(state, goal.goal_due_date, metrics.daysLeft),
    monthlyTip: state === 'active' ? Math.round(metrics.monthlyTip * 100) / 100 : 0,
    canSave: state === 'active' || state === 'overdue',
    canTransfer: state !== 'archived' && goal.amount > 0,
  };
};

export type GoalView = ReturnType<typeof goalView>;
