import {
  assertOwnerOnAllowList,
  isPersonalContextAllowed,
} from '@/lib/server/agent-allowed-contexts';
import { AgentAuthError, type AgentContext } from '@/lib/server/resolve-agent-context';
import { formatCurrency } from '@/lib/utils';

/**
 * A member-to-house transfer is always a personal expense plus a house income,
 * so making, correcting or undoing one needs both sides in the allow-list.
 */
export const assertBothSidesAllowed = (
  agent: Pick<AgentContext, 'userId' | 'allowedContexts'>,
  houseId: number,
) => {
  if (!isPersonalContextAllowed(agent.userId, agent.allowedContexts)) {
    throw new AgentAuthError(
      'Esta conexión no tiene autorizada tu cuenta personal; no puede mover aportes a la casa',
      403,
    );
  }
  assertOwnerOnAllowList(agent.allowedContexts, 'house', houseId);
};

/** `{ warning }` when a wallet the money left ended below zero, `{}` otherwise. */
export const negativeBalanceWarning = (
  wallets: ({ name: string; balance: number } | null)[],
): { warning?: string } => {
  const below = wallets.flatMap((wallet) => (wallet && wallet.balance < 0 ? [wallet] : []));
  if (below.length === 0) return {};
  return {
    warning: below
      .map(({ name, balance }) => `${name} quedó con saldo negativo: ${formatCurrency(balance)}.`)
      .join(' '),
  };
};
