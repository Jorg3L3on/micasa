import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOUSE_A,
  RESOURCE_ID,
  contextUserB,
  forbiddenHouseContext,
  requestFor,
  paramsOf,
} from '@/test/isolation/helpers';

const {
  getOwnerContext,
  getLenderByIdForOwner,
  payLenderForOwner,
  payoffLenderForOwner,
  undoLenderPaymentForOwner,
  listLendersByOwner,
  mergeLendersForOwner,
  splitLenderForOwner,
} = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  getLenderByIdForOwner: vi.fn(),
  payLenderForOwner: vi.fn(),
  payoffLenderForOwner: vi.fn(),
  undoLenderPaymentForOwner: vi.fn(),
  listLendersByOwner: vi.fn(),
  mergeLendersForOwner: vi.fn(),
  splitLenderForOwner: vi.fn(),
}));

vi.mock('@/lib/server/get-owner-context', () => ({
  getOwnerContext,
}));

vi.mock('@/lib/finance/lender.service', () => ({
  getLenderByIdForOwner,
  payLenderForOwner,
  payoffLenderForOwner,
  undoLenderPaymentForOwner,
  listLendersByOwner,
  mergeLendersForOwner,
  splitLenderForOwner,
  createLenderForOwner: vi.fn(),
}));

import { GET as getLender } from '@/app/api/lenders/[id]/route';
import { POST as payLender } from '@/app/api/lenders/[id]/pay/route';
import { POST as payoffLender } from '@/app/api/lenders/[id]/payoff/route';
import { POST as mergeLender } from '@/app/api/lenders/[id]/merge/route';
import { POST as splitLender } from '@/app/api/lenders/[id]/split/route';
import { DELETE as undoPayment } from '@/app/api/lenders/[id]/payments/[paymentId]/route';
import { GET as listLenders } from '@/app/api/lenders/route';
import { DomainError } from '@/lib/finance/domain-error';

describe('isolation: lenders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(contextUserB);
    getLenderByIdForOwner.mockRejectedValue(new DomainError('NOT_FOUND', 'Prestamista no encontrado'));
    payLenderForOwner.mockRejectedValue(new DomainError('NOT_FOUND', 'Prestamista no encontrado'));
    payoffLenderForOwner.mockRejectedValue(new DomainError('NOT_FOUND', 'Prestamista no encontrado'));
    undoLenderPaymentForOwner.mockRejectedValue(
      new DomainError('NOT_FOUND', 'Pago del prestamista no encontrado'),
    );
    listLendersByOwner.mockResolvedValue([]);
    mergeLendersForOwner.mockRejectedValue(new DomainError('NOT_FOUND', 'Prestamista no encontrado'));
    splitLenderForOwner.mockRejectedValue(new DomainError('NOT_FOUND', 'Prestamista no encontrado'));
  });

  it('GET /api/lenders/[id] → 404 for another owner', async () => {
    const response = await getLender(
      requestFor(`/api/lenders/${RESOURCE_ID}`) as Parameters<typeof getLender>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain('SECRET');
  });

  it('POST /api/lenders/[id]/payoff → 404 for another owner', async () => {
    const response = await payoffLender(
      requestFor(`/api/lenders/${RESOURCE_ID}/payoff`, {
        method: 'POST',
        body: { mode: 'EXTERNAL', loans: [{ loanId: 1, amount: 100 }] },
      }) as Parameters<typeof payoffLender>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
    expect(payoffLenderForOwner).toHaveBeenCalledWith(
      RESOURCE_ID,
      contextUserB.ownerFilter,
      expect.objectContaining({ loans: [{ loanId: 1, amount: 100 }] }),
    );
  });

  it('POST /api/lenders/[id]/pay → 404 for another owner', async () => {
    const response = await payLender(
      requestFor(`/api/lenders/${RESOURCE_ID}/pay`, {
        method: 'POST',
        body: { mode: 'EXTERNAL', paidAt: '2026-09-10' },
      }) as Parameters<typeof payLender>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
  });

  it('POST /api/lenders/[id]/merge → 404 for another owner', async () => {
    const response = await mergeLender(
      requestFor(`/api/lenders/${RESOURCE_ID}/merge`, {
        method: 'POST',
        body: { targetLenderId: RESOURCE_ID + 1 },
      }) as Parameters<typeof mergeLender>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
  });

  it('POST /api/lenders/[id]/split → 404 for another owner', async () => {
    const response = await splitLender(
      requestFor(`/api/lenders/${RESOURCE_ID}/split`, {
        method: 'POST',
        body: { loanIds: [RESOURCE_ID], name: 'Otro' },
      }) as Parameters<typeof splitLender>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
  });

  it('DELETE /api/lenders/[id]/payments/[paymentId] → 404 for another owner', async () => {
    const response = await undoPayment(
      requestFor(`/api/lenders/${RESOURCE_ID}/payments/${RESOURCE_ID}`, {
        method: 'DELETE',
      }) as Parameters<typeof undoPayment>[0],
      {
        params: Promise.resolve({
          id: String(RESOURCE_ID),
          paymentId: String(RESOURCE_ID),
        }),
      },
    );

    expect(response.status).toBe(404);
  });

  it('GET /api/lenders → 403 when house context is forbidden', async () => {
    getOwnerContext.mockResolvedValue(forbiddenHouseContext);

    const response = await listLenders(
      requestFor('/api/lenders', {
        ownerType: 'house',
        ownerId: HOUSE_A,
      }) as Parameters<typeof listLenders>[0],
    );

    expect(response.status).toBe(403);
  });
});
