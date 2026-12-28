import { describe, expect, it } from 'vitest';
import type { LenderListItem } from '@/types/lenders';
import type { LoanListItem, LoanPaymentListItem } from '@/types/loans';
import {
  buildLoanMonths,
  findBiggestDrop,
  groupLoansByLender,
  groupUpcomingPayments,
  listMonthPayments,
  listSettledLenders,
  pickMonthLabels,
  summarizeFortnightDue,
  summarizeGroups,
  type LoanMonth,
} from './loans-overview';

const TODAY = '2027-01-04';
let nextId = 1;

const makeLoan = (
  id: number,
  lenderId: number | null,
  amount: number,
  dates: string[],
  over: Partial<LoanListItem> = {},
): LoanListItem => {
  const payments: LoanPaymentListItem[] = dates.map((dueDate, index) => ({
    id: nextId++,
    loanId: id,
    sequence: index + 1,
    dueDate,
    amount,
    status: 'SCHEDULED',
    paidAt: null,
    sourceWalletId: null,
    sourceWalletName: null,
    linkedExpenseId: null,
    lenderPaymentId: null,
    note: null,
  }));
  return {
    id,
    name: `Contrato ${id}`,
    lender: `Prestamista ${lenderId}`,
    lenderId,
    type: 'PERSONAL',
    status: 'ACTIVE',
    principalAmount: 0,
    totalPayable: amount * dates.length,
    paymentAmount: amount,
    paymentCount: dates.length,
    frequency: 'MONTHLY',
    startDate: dates[0] ?? TODAY,
    paymentSource: 'WALLET',
    sourceWalletId: 1,
    sourceWalletName: 'Débito casa',
    linkedWalletId: null,
    linkedWalletName: null,
    incomeTemplateId: null,
    incomeTemplateName: null,
    notes: null,
    paidAmount: 0,
    remainingAmount: amount * dates.length,
    paidPayments: 0,
    remainingPayments: dates.length,
    overduePayment: null,
    nextPayment: null,
    payments,
    ...over,
  };
};

const makeLender = (id: number, loans: LoanListItem[] = []): LenderListItem => {
  const included = loans
    .filter((loan) => loan.lenderId === id && loan.paymentSource === 'WALLET')
    .flatMap((loan) => (loan.payments ?? []).slice(0, 1))
    .map((row) => ({ ...row, loanName: '' }));
  return {
    id,
    name: `Prestamista ${id}`,
    providerIconKey: null,
    notes: null,
    active: true,
    remainingPrincipal: 0,
    activeContractCount: 0,
    payrollOnly: false,
    payWindow: {
      amount: included.reduce((total, row) => total + row.amount, 0),
      commitmentDate: null,
      commitmentDateEnd: null,
      isRange: false,
      canPay: included.length > 0,
      included,
    },
    loans: [],
  };
};

const loans = [
  makeLoan(1, 1, 1000, ['2027-01-15', '2027-02-15', '2027-03-15'], {
    paidAmount: 1000,
    paidPayments: 1,
  }),
  makeLoan(2, 2, 100, ['2026-12-28', '2027-01-28']),
  makeLoan(3, 2, 50, ['2026-12-28']),
  makeLoan(4, 3, 200, ['2027-01-14'], { paymentSource: 'PAYROLL_DEDUCTION' }),
  makeLoan(5, 4, 10, [], { status: 'PAID_OFF', paidAmount: 10 }),
  makeLoan(6, null, 30, ['2027-01-31']),
];
const lenders = [1, 2, 3, 4].map((id) => makeLender(id, loans));
const groups = groupLoansByLender(lenders, loans, 'ACTIVE', TODAY);

describe('groupLoansByLender', () => {
  it('puts late lenders first and then the biggest debt', () => {
    expect(groups.map((group) => group.name)).toEqual([
      'Prestamista 2',
      'Prestamista 1',
      'Prestamista 3',
      'Sin prestamista',
    ]);
  });

  it('adds up what is left, what is late and the next payment', () => {
    const [late, first] = groups;
    expect(late).toMatchObject({
      remaining: 250,
      overdueAmount: 150,
      overdueCount: 2,
      next: { date: '2027-01-28', amount: 100, daysLeft: 24 },
      payAmount: 150,
    });
    expect(first).toMatchObject({ remaining: 3000, paid: 1000, total: 4000, pct: 25 });
  });

  it('knows a lender paid only from the salary, with nothing to pay by hand', () => {
    expect(groups[2]).toMatchObject({ payrollOnly: true, payAmount: 0 });
  });

  it('lists only the asked status', () => {
    const paid = groupLoansByLender(lenders, loans, 'PAID_OFF', TODAY);
    expect(paid.map((group) => group.name)).toEqual(['Prestamista 4']);
  });
});

describe('summarizeGroups', () => {
  it('adds every lender', () => {
    expect(summarizeGroups(groups)).toEqual({
      remaining: 3480,
      total: 4480,
      pct: (1000 / 4480) * 100,
      overdueAmount: 150,
      endYmd: '2027-03-15',
    });
  });

  it('is empty without loans', () => {
    expect(summarizeGroups([])).toMatchObject({ remaining: 0, pct: 0, endYmd: null });
  });
});

describe('listSettledLenders', () => {
  it('leaves out lenders that still have open or paused loans', () => {
    const more = [
      ...loans,
      makeLoan(7, 1, 10, [], { status: 'PAID_OFF' }),
      makeLoan(8, 3, 10, [], { status: 'PAID_OFF' }),
    ];
    expect(listSettledLenders(lenders, more, TODAY).map((row) => row.name)).toEqual([
      'Prestamista 4',
    ]);
  });
});

describe('groupUpcomingPayments', () => {
  const upcoming = groupUpcomingPayments(groups, TODAY);

  it('separates late, this quincena and the ones after', () => {
    expect(upcoming.map((group) => [group.kind, group.total])).toEqual([
      ['overdue', 150],
      ['current', 200],
      ['later', 1100],
      // The 31st already belongs to the first quincena of February.
      ['later', 30],
      ['later', 1000],
      ['later', 1000],
    ]);
    expect(upcoming[2]).toMatchObject({ startYmd: '2027-01-15', endYmd: '2027-01-30' });
  });

  it('joins the installments of one lender on the same day', () => {
    expect(upcoming[0]!.items).toHaveLength(1);
    expect(upcoming[0]!.items[0]).toMatchObject({ count: 2, payable: true, payroll: false });
  });

  it('joins every late installment of a lender in one row, from the oldest', () => {
    const late = groupLoansByLender(
      [],
      [makeLoan(7, null, 10, ['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01'])],
      'ACTIVE',
      TODAY,
    );
    const [overdue, next] = groupUpcomingPayments(late, TODAY);
    expect(overdue!.items).toHaveLength(1);
    expect(overdue!.items[0]).toMatchObject({
      date: '2026-11-01',
      severalDates: true,
      count: 3,
      amount: 30,
    });
    expect(next!.items[0]).toMatchObject({ date: '2027-02-01', severalDates: false });
  });

  it('never offers to pay what comes out of the salary', () => {
    expect(upcoming[1]!.items[0]).toMatchObject({ payroll: true, payable: false });
  });

  it('adds late payments to what is due this quincena', () => {
    expect(summarizeFortnightDue(upcoming)).toEqual({ amount: 350, count: 2, overdueCount: 1 });
  });
});

describe('buildLoanMonths', () => {
  it('counts late payments in the current month and splits by lender', () => {
    const months = buildLoanMonths(groups, TODAY);
    expect(months.map((row) => [row.month, row.amount])).toEqual([
      ['2027-01', 1480],
      ['2027-02', 1000],
      ['2027-03', 1000],
    ]);
    expect(months[0]!.byLender['2']).toBe(250);
  });

  it('keeps months without payments so time is not cut', () => {
    const gap = groupLoansByLender(
      [],
      [makeLoan(9, null, 10, ['2027-11-05', '2028-02-05'])],
      'ACTIVE',
      TODAY,
    );
    expect(buildLoanMonths(gap, TODAY).map((row) => row.month)).toEqual([
      '2027-11',
      '2027-12',
      '2028-01',
      '2028-02',
    ]);
  });

  it('is empty without loans', () => {
    expect(buildLoanMonths([], TODAY)).toEqual([]);
  });
});

describe('listMonthPayments', () => {
  it('takes what is late and due this month, without the salary part', () => {
    expect(
      listMonthPayments(groups, TODAY).map((row) => [
        row.group.name,
        row.installments.length,
        row.amount,
        row.hasOverdue,
      ]),
    ).toEqual([
      ['Prestamista 2', 3, 250, true],
      ['Prestamista 1', 1, 1000, false],
      ['Sin prestamista', 1, 30, false],
    ]);
  });
});

const months = (amounts: number[], start = 1): LoanMonth[] =>
  amounts.map((amount, index) => {
    const at = start - 1 + index;
    return {
      month: `${2027 + Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`,
      amount,
      byLender: {},
    };
  });

describe('findBiggestDrop', () => {
  it('ignores the first step and picks the largest one after it', () => {
    expect(findBiggestDrop(months([900, 300, 280, 100, 90]))).toBe(3);
  });

  it('has no flag when payments stay almost the same', () => {
    expect(findBiggestDrop(months([300, 300, 299, 298]))).toBeNull();
    expect(findBiggestDrop(months([300]))).toBeNull();
  });
});

describe('pickMonthLabels', () => {
  const rows = months(Array.from({ length: 16 }, () => 10));

  it('names every month when they fit', () => {
    expect(pickMonthLabels(rows, { selected: 0, drop: 9, columnWidth: 45 }).size).toBe(16);
  });

  it('names every third one on a phone and keeps January and the drop', () => {
    expect(
      [...pickMonthLabels(rows, { selected: 0, drop: 9, columnWidth: 20 })].sort((a, b) => a - b),
    ).toEqual([0, 3, 6, 9, 12, 15]);
  });

  it('spreads the names out on a long loan', () => {
    const long = months(Array.from({ length: 60 }, () => 10));
    const picked = [
      ...pickMonthLabels(long, { selected: 0, drop: null, columnWidth: 5 }),
    ].sort((a, b) => a - b);
    picked.slice(1).forEach((value, index) => {
      expect(value - picked[index]!).toBeGreaterThanOrEqual(6);
    });
    expect(picked).toContain(12);
  });
});
