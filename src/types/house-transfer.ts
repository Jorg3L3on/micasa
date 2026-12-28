/** GET /api/transfers/[id]: a member-to-house transfer as one thing, not as its two halves. */
export type HouseTransferDetailDto = {
  id: number;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  note: string | null;
  userName: string;
  userId: number;
  houseId: number;
  houseName: string;
  /** Sent back with a correction or an undo, so neither acts on something the person did not see. */
  version: string;
  /** Only whoever sent the money, while they belong to the house. */
  canChange: boolean;
  /** Any member of the house, while the money is in no house wallet. */
  canReceive: boolean;
  /** Why it cannot be corrected or undone; null when it can. */
  lockedReason: string | null;
  /** Wallet the money left. Null when it left none, and for anybody but its owner. */
  personal: { walletId: number; walletName: string; balance: number } | null;
  /** Wallet the money entered. Null when it entered none, and for who is not in the house. */
  house: { walletId: number; walletName: string; balance: number } | null;
};
