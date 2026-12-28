/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  context: { type: 'house', id: 1 } as { type: string; id: number },
  answers: [] as Array<(data: unknown) => void>,
}));

vi.mock('@/context/finance-context', () => ({
  useFinanceContext: () => ({ context: state.context }),
}));
vi.mock('@/lib/api/client-fetch', () => ({
  clientFetchFromApi: () => new Promise((resolve) => state.answers.push(resolve)),
}));

import MemberAssigneeSelect from '@/components/assignee/MemberAssigneeSelect';

const answer = (index: number, id: number, name: string) =>
  act(async () => state.answers[index]({ users: [{ id, name, email: 'a@example.com' }] }));

afterEach(() => {
  cleanup();
  state.answers = [];
  state.context = { type: 'house', id: 1 };
});

describe('MemberAssigneeSelect', () => {
  it('waits for the members, then can be used', async () => {
    render(<MemberAssigneeSelect value="" onChange={() => {}} />);
    const box = screen.getByRole('combobox') as HTMLButtonElement;
    expect(box.textContent).toContain('Cargando…');
    expect(box.disabled).toBe(true);
    await answer(0, 1, 'Ana');
    expect(box.textContent).toContain('Elige un miembro');
    expect(box.disabled).toBe(false);
  });

  it('ignores a late answer from the house that was open before', async () => {
    const view = render(<MemberAssigneeSelect value="" onChange={() => {}} />);
    state.context = { type: 'house', id: 2 };
    view.rerender(<MemberAssigneeSelect value="" onChange={() => {}} />);
    await answer(0, 1, 'Ana');
    expect((screen.getByRole('combobox') as HTMLButtonElement).disabled).toBe(true);
    await answer(1, 2, 'Luis');
    expect((screen.getByRole('combobox') as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows nothing in a personal account', () => {
    state.context = { type: 'user', id: 1 };
    expect(render(<MemberAssigneeSelect value="" onChange={() => {}} />).container.innerHTML).toBe('');
  });
});
