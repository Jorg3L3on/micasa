import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import prisma from '@/lib/prisma';
import {
  addCalendarDays,
  formatCalendarDate,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import {
  computeMovementTotals,
  listWalletMovements,
} from '@/lib/finance/wallet-movements';
import type {
  WalletDetail,
  WalletMovementsResponse,
} from '@/types/wallet-movements';

const MAX_LATEST = 10;
const LATEST_WINDOW_DAYS = 90;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function firstDayOfMonth(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function lastDayOfMonth(now: Date): string {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const { id } = await params;
      const walletId = Number(id);
      if (!Number.isFinite(walletId) || walletId <= 0) {
        return NextResponse.json(
          { error: 'ID inválido' },
          { status: 400 },
        );
      }

      const wallet = await prisma.wallet.findFirst({
        where: { id: walletId, ...ownerFilter },
      });
      if (!wallet) {
        return NextResponse.json(
          { error: 'Billetera no encontrada' },
          { status: 404 },
        );
      }

    const { searchParams } = new URL(request.url);
    const now = new Date();
    // `latest=N`: the N most recent movements of the last LATEST_WINDOW_DAYS.
    const latestRaw = Number(searchParams.get('latest'));
    const latest =
      Number.isInteger(latestRaw) && latestRaw >= 1 && latestRaw <= MAX_LATEST
        ? latestRaw
        : null;
    const latestTo = todayCalendarDate();
    const fromRaw =
      searchParams.get('from') ??
      (latest ? addCalendarDays(latestTo, -LATEST_WINDOW_DAYS) : firstDayOfMonth(now));
    const toRaw =
      searchParams.get('to') ?? (latest ? latestTo : lastDayOfMonth(now));
    if (!DATE_RE.test(fromRaw) || !DATE_RE.test(toRaw)) {
      return NextResponse.json(
        { error: 'Fechas inválidas' },
        { status: 400 },
      );
    }

    const allMovements = await listWalletMovements(
      walletId,
      ownerFilter,
      fromRaw,
      toRaw,
    );
    const movements = latest ? allMovements.slice(0, latest) : allMovements;
    const totals = computeMovementTotals(movements);

      const walletDetail: WalletDetail = {
        id: wallet.id,
        name: wallet.name,
        provider_icon_key: wallet.provider_icon_key ?? null,
        type: wallet.type,
        amount: Number(wallet.amount),
        credit_limit: wallet.credit_limit == null ? null : Number(wallet.credit_limit),
        temporary_credit_limit:
          wallet.temporary_credit_limit == null
            ? null
            : Number(wallet.temporary_credit_limit),
        active: wallet.active,
        include_in_liquidity: wallet.include_in_liquidity,
        cutoff_day: wallet.cutoff_day,
        due_day: wallet.due_day,
        minimum_payment:
          wallet.minimum_payment == null ? null : Number(wallet.minimum_payment),
        apr_annual: wallet.apr_annual == null ? null : Number(wallet.apr_annual),
        cat_annual: wallet.cat_annual == null ? null : Number(wallet.cat_annual),
        goal_amount: wallet.goal_amount == null ? null : Number(wallet.goal_amount),
        goal_due_date:
          wallet.goal_due_date == null
            ? null
            : formatCalendarDate(wallet.goal_due_date),
        created_at: wallet.created_at.toISOString(),
        assignee_user_id: wallet.assignee_user_id ?? null,
      };

      const response: WalletMovementsResponse = {
        wallet: walletDetail,
        range: { from: fromRaw, to: toRaw },
        movements,
        totals,
      };

      return NextResponse.json(response, { status: 200 });
    });
  } catch (error) {
    console.error('Error fetching wallet movements:', error);
    return NextResponse.json(
      { error: 'No se pudieron cargar los movimientos' },
      { status: 500 },
    );
  }
}
