import { formatCurrency } from '@/lib/utils';
import type { HouseTransferDetailDto } from '@/types/house-transfer';

/** Safari breaks a line after a minus, and "-$200.00" then reads as positive: a word joiner holds them together. */
export const wholeAmount = (value: number) => formatCurrency(value).replace('-', '-\u2060');

const cents = (value: number) => Math.round(value * 100) / 100;

export type TransferWallet = NonNullable<HouseTransferDetailDto['personal']>;

/** How the transfer would end: its amount (0 to undo it) and the wallet of each side. */
export type TransferTarget = {
  amount: number;
  personal: TransferWallet | null;
  house: TransferWallet | null;
};

type WalletChange = { name: string; balance: number; delta: number };

/** `sign` is what the side does to its wallet: the personal one pays, the house one receives. */
const sideChanges = (
  sign: 1 | -1,
  before: { wallet: TransferWallet | null; amount: number },
  after: { wallet: TransferWallet | null; amount: number },
): WalletChange[] =>
  (before.wallet?.walletId === after.wallet?.walletId
    ? [{ wallet: before.wallet, delta: cents(after.amount - before.amount) }]
    : [
        { wallet: before.wallet, delta: -before.amount },
        { wallet: after.wallet, delta: after.amount },
      ]
  ).flatMap(({ wallet, delta }) =>
    wallet && delta !== 0
      ? [{ name: wallet.walletName, balance: wallet.balance, delta: sign * delta }]
      : [],
  );

const line = ({ name, balance, delta }: WalletChange) =>
  `${name} ${delta > 0 ? 'recibe' : 'pierde'} ${wholeAmount(Math.abs(delta))}: pasa de ${wholeAmount(balance)} a ${wholeAmount(cents(balance + delta))}.`;

type Current = Pick<HouseTransferDetailDto, 'amount' | 'personal' | 'house'>;

const changesOf = (current: Current, target: TransferTarget) => {
  const side = (name: 'personal' | 'house', sign: 1 | -1) =>
    sideChanges(
      sign,
      { wallet: current[name], amount: current.amount },
      { wallet: target[name], amount: target.amount },
    );
  return { personal: side('personal', -1), house: side('house', 1) };
};

/** What each wallet does when the transfer goes from how it is to `target`. */
export const transferBalanceChanges = (current: Current, target: TransferTarget): string[] => {
  const { personal, house } = changesOf(current, target);
  if (personal.length === 0 && house.length === 0 && current.amount === target.amount) return [];
  return [
    ...(target.personal || current.personal
      ? personal.map(line)
      : ['Tu saldo no cambia: el dinero no salió de una billetera tuya.']),
    ...(target.house || current.house
      ? house.map(line)
      : ['El saldo de la casa no cambia: todavía no recibe este dinero.']),
  ];
};

/** One notice per wallet that loses money and ends below zero. It can still be saved. */
export const transferNegativeWarnings = (current: Current, target: TransferTarget): string[] => {
  const { personal, house } = changesOf(current, target);
  return [...personal, ...house]
    .filter(({ balance, delta }) => delta < 0 && cents(balance + delta) < 0)
    .map(
      ({ name, balance, delta }) =>
        `${name} no tiene saldo suficiente y quedará en ${wholeAmount(cents(balance + delta))}. Puedes guardar de todos modos.`,
    );
};

export const undoTransferCopy = (transfer: HouseTransferDetailDto): string =>
  [
    `Se borran tu gasto y el ingreso de ${transfer.houseName}.`,
    ...transferBalanceChanges(transfer, {
      amount: 0,
      personal: transfer.personal,
      house: transfer.house,
    }),
    'No se puede recuperar.',
  ].join(' ');
