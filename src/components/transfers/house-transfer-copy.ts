import { formatCurrency } from '@/lib/utils';
import type { HouseTransferDetailDto } from '@/types/house-transfer';

const cents = (value: number) => Math.round(value * 100) / 100;

const change = (name: string, balance: number, delta: number) =>
  `${name} ${delta > 0 ? 'recibe' : 'pierde'} ${formatCurrency(Math.abs(delta))}: pasa de ${formatCurrency(balance)} a ${formatCurrency(cents(balance + delta))}.`;

/** What each wallet does when the transfer goes from its amount to `newAmount` (0 to undo it). */
export const transferBalanceChanges = (
  { amount, personal, house }: Pick<HouseTransferDetailDto, 'amount' | 'personal' | 'house'>,
  newAmount: number,
): string[] => {
  const extra = cents(newAmount - amount);
  if (extra === 0) return [];
  return [
    personal
      ? change(personal.walletName, personal.balance, -extra)
      : 'Tu saldo no cambia: el dinero no salió de una billetera tuya.',
    house
      ? change(house.walletName, house.balance, extra)
      : 'El saldo de la casa no cambia: todavía no recibe este dinero.',
  ];
};

export const undoTransferCopy = (transfer: HouseTransferDetailDto): string =>
  [
    `Se borran tu gasto y el ingreso de ${transfer.houseName}.`,
    ...transferBalanceChanges(transfer, 0),
    'No se puede recuperar.',
  ].join(' ');
