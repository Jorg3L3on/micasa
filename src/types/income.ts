/** GET /api/incomes/[id]: what the edit form and the delete confirmation need. */
export type IncomeDetailDto = {
  id: number;
  name: string;
  amount: number;
  /** YYYY-MM-DD */
  date: string;
  categoryId: number | null;
  wallet: {
    id: number;
    name: string;
    type: string;
    amount: number;
    provider_icon_key: string | null;
  } | null;
  /** The amount is already in the wallet balance. */
  credited: boolean;
  /** Why it cannot be edited or deleted here; null when it can. */
  lockedReason: string | null;
  /** Set when it comes from a member-to-house transfer: that is what can be corrected or undone. */
  transferId: number | null;
};
