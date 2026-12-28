import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  findFirstWallet,
  createScheduled,
  updateScheduled,
  deleteScheduled,
  findUniqueScheduled,
} = vi.hoisted(() => ({
  findFirstWallet: vi.fn(),
  createScheduled: vi.fn(),
  updateScheduled: vi.fn(),
  deleteScheduled: vi.fn(),
  findUniqueScheduled: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    wallet: { findFirst: findFirstWallet },
    creditCardScheduledPayment: {
      create: createScheduled,
      update: updateScheduled,
      delete: deleteScheduled,
      findUnique: findUniqueScheduled,
    },
  },
}));

import {
  createScheduledPayment,
} from '@/lib/finance/credit-card-scheduled-payment.service';
import { parseCalendarDate } from '@/lib/calendar-dates';

const ownerFilter = { user_id: 1, house_id: null } as const;

const creditWallet = {
  id: 5,
  type: 'CREDIT_CARD',
  user_id: 1,
  house_id: null,
};

describe('credit-card-scheduled-payment.service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findFirstWallet.mockResolvedValue(creditWallet);
  });

  it('creates scheduled payment without touching wallet debt', async () => {
    createScheduled.mockResolvedValue({
      id: 1,
      credit_card_wallet_id: 5,
      due_date: parseCalendarDate('2026-09-15'),
      amount: 1200,
      label: 'MSI prueba',
      status: 'SCHEDULED',
      paid_at: null,
    });

    const item = await createScheduledPayment(5, ownerFilter, {
      due_date: '2026-09-15',
      amount: 1200,
      label: 'MSI prueba',
    });

    expect(item).toMatchObject({
      id: 1,
      amount: 1200,
      dueDate: '2026-09-15',
      status: 'SCHEDULED',
    });
    expect(createScheduled).toHaveBeenCalledOnce();
  });
});
