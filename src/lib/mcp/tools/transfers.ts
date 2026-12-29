import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { todayCalendarDate } from '@/lib/calendar-dates';
import {
  correctHouseTransfer,
  findHouseTransferId,
  getHouseTransferDetail,
  undoHouseTransfer,
} from '@/lib/finance/house-transfer-changes.service';
import { createWalletTransferForOwner } from '@/lib/finance/wallet-transfer.service';
import { correctHouseTransferSchema } from '@/schemas/house-transfer.schema';
import { createWalletTransferSchema } from '@/schemas/wallet-transfer.schema';
import { defineOwnerTool } from '@/lib/mcp/define-tool';
import { McpToolError } from '@/lib/mcp/errors';
import { assertBothSidesAllowed, negativeBalanceWarning } from '@/lib/mcp/house-transfer-access';
import { dateYmd } from '@/lib/mcp/schemas';
import { resolveWalletRef } from '@/lib/mcp/resolvers';
import type { AgentContext } from '@/lib/server/resolve-agent-context';

/** Default note when a transfer feeds or drains a savings goal. */
const defaultTransferNote = (fromType: string, toType: string): string | null => {
  if (toType === 'GOAL') return 'Aporte a meta';
  if (fromType === 'GOAL') return 'Retiro de meta';
  return null;
};

const houseTransferRef = {
  transfer_id: z.number().int().positive().optional().describe('Transferencia, de transfer_to_house.'),
  expense_id: z.number().int().positive().optional().describe('O su gasto personal, de list_expenses.'),
  income_id: z.number().int().positive().optional().describe('O su ingreso en la casa, de list_incomes.'),
};

/** The transfer as it is now, once the connection is known to cover both of its sides. */
const loadHouseTransfer = async (
  agent: AgentContext,
  ref: { transfer_id?: number; expense_id?: number; income_id?: number },
) => {
  const { transfer_id: transferId, expense_id: expenseId, income_id: incomeId } = ref;
  if ([transferId, expenseId, incomeId].filter((id) => id != null).length !== 1) {
    throw new McpToolError('VALIDATION', 'Indica solo uno: transfer_id, expense_id o income_id');
  }
  const id =
    transferId ??
    (await findHouseTransferId(
      agent,
      expenseId != null ? { expenseId } : { incomeId: incomeId as number },
    ));
  const transfer = await getHouseTransferDetail(id, agent);
  assertBothSidesAllowed(agent, transfer.houseId);
  return transfer;
};

const optionalWalletId = async (
  owner: { user_id: number; house_id: null } | { user_id: null; house_id: number },
  id: number | undefined,
  name: string | undefined,
) => (id != null || name ? (await resolveWalletRef(owner, id, name)).id : undefined);

export function registerTransferTools(server: McpServer) {
  defineOwnerTool(server, {
    name: 'transfer',
    title: 'Transferir entre billeteras',
    description:
      'Mueve dinero entre billeteras de activo del contexto: efectivo, débito y metas (aportar a una meta o retirar de ella). No es pago de tarjeta (usa add_card_payment) ni aporte a la casa (usa transfer_to_house). El origen puede quedar en negativo salvo metas.',
    scope: 'write',
    annotations: { destructiveHint: false, idempotentHint: false },
    input: {
      from_wallet_id: z.number().int().positive().optional().describe('Billetera origen, de list_wallets.'),
      from_wallet_name: z.string().trim().min(1).optional().describe('Nombre de la billetera origen.'),
      to_wallet_id: z.number().int().positive().optional().describe('Billetera destino.'),
      to_wallet_name: z.string().trim().min(1).optional().describe('Nombre de la billetera destino.'),
      amount: z.number().positive().describe('Monto en MXN.'),
      transfer_date: dateYmd.optional().describe('Default: hoy CDMX.'),
      note: z.string().trim().max(200).optional().describe('Nota opcional.'),
    },
    run: async (agent, args) => {
      const fromWallet = await resolveWalletRef(
        agent.ownerFilter,
        args.from_wallet_id,
        args.from_wallet_name,
      );
      const toWallet = await resolveWalletRef(
        agent.ownerFilter,
        args.to_wallet_id,
        args.to_wallet_name,
      );

      // Same schema as the REST route (rejects origin = destination).
      const input = createWalletTransferSchema.parse({
        from_wallet_id: fromWallet.id,
        to_wallet_id: toWallet.id,
        amount: args.amount,
        fee_amount: 0,
        transferred_at: args.transfer_date ?? todayCalendarDate(),
        note: args.note ?? defaultTransferNote(fromWallet.type, toWallet.type),
        exclude_from_report: true,
      });
      const result = await createWalletTransferForOwner(agent.ownerFilter, input);

      return {
        transfer_id: result.id,
        amount: result.amount,
        from_wallet_id: result.from_wallet_id,
        to_wallet_id: result.to_wallet_id,
        from_balance: result.from_wallet_amount,
        to_balance: result.to_wallet_amount,
        transferred_at: result.transferred_at,
      };
    },
  });

  defineOwnerTool(server, {
    name: 'update_house_transfer',
    title: 'Corregir un aporte a la casa',
    description:
      'Corrige monto, fecha, nota o billeteras de una transferencia a la casa en sus dos lados y mueve los saldos. Solo quien la hizo. Si un lado no tenía billetera, la que indiques recibe el movimiento completo. Puede quedar saldo negativo; la respuesta lo avisa en warning.',
    scope: 'write',
    annotations: { destructiveHint: false, idempotentHint: true },
    input: {
      ...houseTransferRef,
      amount: z.number().positive().optional().describe('Nuevo monto.'),
      transfer_date: dateYmd.optional().describe('Nueva fecha; pasa a la quincena de ese día.'),
      note: z.string().trim().max(200).optional().describe('Nueva nota; vacía la quita.'),
      user_wallet_id: z.number().int().positive().optional().describe('Nueva billetera personal que paga.'),
      user_wallet_name: z.string().trim().min(1).optional().describe('Nombre de esa billetera.'),
      house_wallet_id: z.number().int().positive().optional().describe('Nueva billetera de la casa que recibe.'),
      house_wallet_name: z.string().trim().min(1).optional().describe('Nombre de esa billetera.'),
    },
    run: async (agent, args) => {
      const before = await loadHouseTransfer(agent, args);
      const userWalletId = await optionalWalletId(
        { user_id: agent.userId, house_id: null },
        args.user_wallet_id,
        args.user_wallet_name,
      );
      const houseWalletId = await optionalWalletId(
        { user_id: null, house_id: before.houseId },
        args.house_wallet_id,
        args.house_wallet_name,
      );
      const changes = {
        amount: args.amount,
        date: args.transfer_date,
        note: args.note,
        user_wallet_id: userWalletId,
        house_wallet_id: houseWalletId,
      };
      if (Object.values(changes).every((value) => value === undefined)) {
        throw new McpToolError('VALIDATION', 'Indica al menos un campo a cambiar');
      }

      // Same schema as the REST route.
      const input = correctHouseTransferSchema.parse({ version: before.version, ...changes });
      await correctHouseTransfer(before.id, agent, input);

      const after = await getHouseTransferDetail(before.id, agent);
      // A wallet that is no longer in the transfer is not in `after`: work out what it was left with.
      const left = [
        after.personal,
        before.house && before.house.walletId !== after.house?.walletId
          ? { ...before.house, balance: before.house.balance - before.amount }
          : after.house,
      ];
      return {
        transfer_id: after.id,
        amount: after.amount,
        transfer_date: after.date,
        note: after.note,
        house_id: after.houseId,
        user_wallet_id: after.personal?.walletId ?? null,
        user_wallet_name: after.personal?.walletName ?? null,
        from_balance: after.personal?.balance ?? null,
        house_wallet_id: after.house?.walletId ?? null,
        house_wallet_name: after.house?.walletName ?? null,
        to_balance: after.house?.balance ?? null,
        ...negativeBalanceWarning(
          left.map((wallet) => wallet && { name: wallet.walletName, balance: wallet.balance }),
        ),
      };
    },
  });

  defineOwnerTool(server, {
    name: 'undo_house_transfer',
    title: 'Deshacer un aporte a la casa',
    description:
      'Borra una transferencia a la casa (gasto personal e ingreso de la casa) y regresa el dinero a la billetera de donde salió. Solo quien la hizo. No se puede recuperar. Requiere confirm: true.',
    scope: 'write',
    annotations: { destructiveHint: true, idempotentHint: false },
    confirm: true,
    input: houseTransferRef,
    run: async (agent, args) => {
      const { id, version, amount, houseId, personal, house } = await loadHouseTransfer(agent, args);
      await undoHouseTransfer(id, agent, version);

      const cents = (value: number) => Math.round(value * 100) / 100;
      const toBalance = house ? cents(house.balance - amount) : null;
      return {
        undone: true,
        transfer_id: id,
        amount,
        house_id: houseId,
        user_wallet_name: personal?.walletName ?? null,
        house_wallet_name: house?.walletName ?? null,
        to_balance: toBalance,
        ...negativeBalanceWarning([
          house && toBalance != null ? { name: house.walletName, balance: toBalance } : null,
        ]),
      };
    },
  });
}
