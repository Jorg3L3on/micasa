import { describe, expect, it } from 'vitest';
import {
  buildUpcomingCreditCardPaymentSources,
  sumUpcomingMsi,
  buildUpcomingCreditCardPaymentsChart,
} from './credit-card-upcoming-payments-chart';

describe('buildUpcomingCreditCardPaymentsChart', () => {
  it('drops paid months before the current month', () => {
    const points = buildUpcomingCreditCardPaymentsChart({
      paymentHistory: [
        { paid_at: '2026-05-10', amount: 4_500 },
        { paid_at: '2026-09-16', amount: 2_700 },
      ],
      installmentActivePurchases: [],
      cutoffDay: 7,
      dueDay: 27,
      scheduledPayments: [],
      installmentPlans: [],
      fromMonthKey: '2026-09',
    });

    expect(points.map((p) => p.monthKey)).toEqual(['2026-09']);
    expect(points[0]?.paid).toBeCloseTo(2_700);
    expect(points[0]?.pending).toBe(0);
  });

  it('spans current month through the last pending month and fills gaps', () => {
    const points = buildUpcomingCreditCardPaymentsChart({
      paymentHistory: [],
      installmentActivePurchases: [
        {
          amount: 1_000,
          payment_date: '2026-10-01',
          credit_installment_current: 1,
          credit_installment_total: 3,
        },
      ],
      cutoffDay: 7,
      dueDay: 27,
      scheduledPayments: [
        { dueDate: '2026-12-15', amount: 500, status: 'SCHEDULED' },
      ],
      installmentPlans: [],
      fromMonthKey: '2026-09',
    });

    // Remaining MSI: Nov + Dec. Scheduled: Dec. Range Sep → Dec.
    expect(points.map((p) => p.monthKey)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(points[2]?.msi).toBe(1_000);
    expect(points[3]?.msi).toBe(1_000);
    expect(points[3]?.scheduled).toBe(500);
    expect(points[3]?.pending).toBe(1_500);
  });

  it('includes scheduled plan cuotas and ignores paid ones', () => {
    const points = buildUpcomingCreditCardPaymentsChart({
      paymentHistory: [],
      installmentActivePurchases: [],
      cutoffDay: 7,
      dueDay: 27,
      scheduledPayments: [
        { dueDate: '2026-08-01', amount: 200, status: 'SCHEDULED' },
        { dueDate: '2026-10-05', amount: 800, status: 'PAID' },
      ],
      installmentPlans: [
        {
          payments: [
            { dueDate: '2026-09-20', amount: 300, status: 'PAID' },
            { dueDate: '2026-10-20', amount: 300, status: 'SCHEDULED' },
            { dueDate: '2026-11-20', amount: 300, status: 'SCHEDULED' },
          ],
        },
      ],
      fromMonthKey: '2026-09',
    });

    expect(points.map((p) => p.monthKey)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
    ]);
    expect(points[0]?.plans).toBe(0);
    expect(points[1]?.plans).toBe(300);
    expect(points[2]?.plans).toBe(300);
    expect(points.every((p) => p.scheduled === 0)).toBe(true);
  });

  it('returns an empty series when nothing is due from this month on', () => {
    const points = buildUpcomingCreditCardPaymentsChart({
      paymentHistory: [{ paid_at: '2026-05-10', amount: 4_500 }],
      installmentActivePurchases: [],
      cutoffDay: 7,
      dueDay: 27,
      scheduledPayments: [
        { dueDate: '2026-06-01', amount: 100, status: 'SCHEDULED' },
      ],
      installmentPlans: [],
      fromMonthKey: '2026-09',
    });

    expect(points).toEqual([]);
  });

  it('lists scheduled, MSI, and plan rows as the source of each pending bar', () => {
    const rows = buildUpcomingCreditCardPaymentSources({
      paymentHistory: [],
      installmentActivePurchases: [
        {
          id: 9,
          description: 'Laptop',
          amount: 1_000,
          payment_date: '2026-10-01',
          credit_installment_current: 1,
          credit_installment_total: 3,
          fortnight_year: 2026,
          fortnight_month: 9,
          fortnight_period: 'FIRST',
        },
      ],
      cutoffDay: 7,
      dueDay: 27,
      scheduledPayments: [
        {
          id: 4,
          dueDate: '2026-12-15',
          amount: 500,
          label: 'Mínimo',
          status: 'SCHEDULED',
        },
      ],
      installmentPlans: [
        {
          id: 2,
          name: 'Sillón',
          payments: [
            { id: 8, dueDate: '2026-11-20', amount: 300, status: 'SCHEDULED' },
          ],
        },
      ],
      fromMonthKey: '2026-09',
    }, '?ownerType=house&ownerId=42');

    expect(rows.map((row) => `${row.monthKey}:${row.kind}`)).toEqual([
      '2026-11:msi',
      '2026-11:plan',
      '2026-12:msi',
      '2026-12:scheduled',
    ]);
    expect(rows[0]).toMatchObject({
      kind: 'msi',
      title: 'Laptop',
      subtitle: 'MSI · cuota 2 de 3',
      fortnightHref:
        '/fortnight/2026/09/FIRST?ownerType=house&ownerId=42',
    });
    expect(rows[1]).toMatchObject({
      kind: 'plan',
      title: 'Sillón',
      amount: 300,
    });
    expect(rows[3]).toMatchObject({
      kind: 'scheduled',
      scheduledPaymentId: 4,
      title: 'Mínimo',
    });
  });
});

describe('a statement that is already paid', () => {
  // Cutoff on the 6th, paid on the 21st. Cuota 2 of 9 was charged on 10 oct,
  // so the statement of 6 nov bills it and the one of 6 dec bills cuota 3.
  const input = {
    paymentHistory: [{ paid_at: '2026-12-28', amount: 540 }],
    installmentActivePurchases: [
      {
        id: 1,
        description: 'Audífonos',
        amount: 450,
        payment_date: '2026-10-10',
        credit_installment_current: 2,
        credit_installment_total: 9,
      },
    ],
    scheduledPayments: [{ id: 2, dueDate: '2026-12-21', amount: 90, status: 'SCHEDULED' as const }],
    installmentPlans: [
      { id: 3, name: 'Sillón', payments: [
        { id: 4, dueDate: '2026-12-20', amount: 60, status: 'SCHEDULED' as const },
        { id: 5, dueDate: '2027-01-20', amount: 60, status: 'SCHEDULED' as const },
      ] },
    ],
    cutoffDay: 6,
    dueDay: 21,
    fromMonthKey: '2026-12',
  };
  const paidStatement = { statement_end: '2026-12-06', cycle_end: '2027-01-06', remaining: 0 };

  it('asks for the cuotas of a statement that is still owed', () => {
    const [december] = buildUpcomingCreditCardPaymentsChart(input);
    expect(december).toMatchObject({ monthKey: '2026-12', msi: 450, scheduled: 90, plans: 60, pending: 600 });
    expect(buildUpcomingCreditCardPaymentSources(input)[0]?.subtitle).toBe('MSI · cuota 3 de 9');
  });

  it('stops asking for them once it is paid, and keeps the next ones', () => {
    const [december, january] = buildUpcomingCreditCardPaymentsChart({ ...input, paidStatement });
    expect(december).toMatchObject({ monthKey: '2026-12', paid: 540, pending: 0 });
    expect(january).toMatchObject({ monthKey: '2027-01', msi: 450, plans: 60, pending: 510 });
    const rows = buildUpcomingCreditCardPaymentSources({ ...input, paidStatement });
    expect(rows.every((row) => row.monthKey > '2026-12')).toBe(true);
    expect(rows[0]?.subtitle).toBe('MSI · cuota 4 de 9');
  });

  it('lowers them, earliest first, when the statement is paid in part', () => {
    // 600 of cuotas, 200 still owed: the payment covered 60 and 340 of the 450 + 90 of the 21st.
    const partly = { ...input, paidStatement: { ...paidStatement, remaining: 200 } };
    const [december, january] = buildUpcomingCreditCardPaymentsChart(partly);
    expect(december).toMatchObject({ plans: 0, pending: 200 });
    expect(january).toMatchObject({ msi: 450, plans: 60 });
    expect(sumUpcomingMsi(partly)).toBe(2700 + december!.msi);
  });

  it('keeps them whole while the statement still asks for more than its cuotas', () => {
    const partly = { ...input, paidStatement: { ...paidStatement, remaining: 900 } };
    expect(buildUpcomingCreditCardPaymentsChart(partly)[0]).toMatchObject({ pending: 600 });
  });

  it('gives the balance a meses that the list adds up to', () => {
    // Cuotas 3 to 9, then 4 to 9 once december is paid.
    expect(sumUpcomingMsi(input)).toBe(3150);
    expect(sumUpcomingMsi({ ...input, paidStatement })).toBe(2700);
  });

  it('puts a cuota in the month it is paid when the due day comes before the cutoff', () => {
    const [first] = buildUpcomingCreditCardPaymentSources({
      ...input,
      installmentActivePurchases: [{ ...input.installmentActivePurchases[0]!, payment_date: '2026-11-10' }],
      scheduledPayments: [],
      installmentPlans: [],
      cutoffDay: 15,
      dueDay: 5,
    });
    // Charged 10 nov, billed 15 nov, paid 5 dec: cuota 3 is paid in january.
    expect(first).toMatchObject({ monthKey: '2027-01', subtitle: 'MSI · cuota 3 de 9' });
  });
});
