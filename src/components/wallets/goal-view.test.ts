import { describe, expect, it } from 'vitest';
import { goalView, type GoalWallet } from './goal-view';

const TODAY = '2026-12-28';

const goal = (overrides: Partial<GoalWallet> = {}): GoalWallet => ({
  id: 1,
  name: 'Viaje',
  amount: 250,
  active: true,
  goal_amount: 1000,
  goal_due_date: '2027-01-15',
  created_at: '2026-12-01',
  ...overrides,
});

describe('goalView', () => {
  it('says what is missing and when it is due', () => {
    const view = goalView(goal(), TODAY);
    expect(view.state).toBe('active');
    expect(view.percent).toBe(25);
    expect(view.remainingText).toBe('Faltan $750.00');
    expect(view.dueText).toContain('18 días');
    expect(view.canSave).toBe(true);
  });

  it('counts a goal as reached before its date', () => {
    const view = goalView(goal({ amount: 1000 }), TODAY);
    expect(view.state).toBe('reached');
    expect(view.remainingText).toBe('Meta alcanzada');
    expect(view.canSave).toBe(false);
    expect(view.canTransfer).toBe(true);
  });

  it('never rounds an unfinished goal up to 100%', () => {
    expect(goalView(goal({ amount: 999 }), TODAY).percent).toBe(99);
  });

  it('names today and tomorrow', () => {
    expect(goalView(goal({ goal_due_date: '2026-12-28' }), TODAY).dueText).toBe('Vence hoy');
    expect(goalView(goal({ goal_due_date: '2026-12-29' }), TODAY).dueText).toBe('Vence mañana');
  });

  it('gives no monthly tip once the goal has expired', () => {
    const view = goalView(goal({ goal_due_date: '2026-11-30' }), TODAY);
    expect(view.state).toBe('overdue');
    expect(view.dueText).toMatch(/^Venció el 30/);
    expect(view.monthlyTip).toBe(0);
  });

  it('keeps an archived goal archived even when it was reached', () => {
    const view = goalView(goal({ amount: 1000, active: false }), TODAY);
    expect(view.state).toBe('archived');
    expect(view.canTransfer).toBe(false);
  });
});
