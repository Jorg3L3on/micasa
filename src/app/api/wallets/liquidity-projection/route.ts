import { parseCalendarDate, formatCalendarDate } from '@/lib/calendar-dates';
import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  getLiquidityPanel,
  getLiquidityProjection,
} from '@/lib/finance/liquidity-projection.service';
import { liquidityProjectionToCsv } from '@/lib/finance/liquidity-projection-csv';
import { logFinanceEvent } from '@/lib/observability/finance-log';
import {
  monthKeyToUntilDate,
  resolveLiquidityFetchWindow,
} from '@/lib/finance/liquidity-chart-range';

const parseOptionalBool = (value: string | null): boolean | undefined => {
  if (value == null) return undefined;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
};

const parseStressPercent = (value: string | null): number | undefined => {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  if (Number.isNaN(n)) return undefined;
  return n;
};

/**
 * GET …/api/wallets/liquidity-projection
 * Query: until, omitZero, format=json|csv, stressCyclePercent, includeUnpaid, includeTemplates,
 * view=panel (JSON only: the slim answer of the Análisis screen, see liquidity-panel-view.ts)
 */
export async function GET(request: NextRequest) {
  const started = Date.now();
  try {
    return await withOwnerContext(request, async (context) => {
      const { searchParams } = new URL(request.url);
      const untilParam = searchParams.get('until');
      const omitZeroParam = parseOptionalBool(searchParams.get('omitZero'));
      const format = searchParams.get('format') ?? 'json';
      const stressCyclePercent = parseStressPercent(
        searchParams.get('stressCyclePercent'),
      );
      const includeUnpaid = parseOptionalBool(searchParams.get('includeUnpaid'));
      const includeTemplates = parseOptionalBool(
        searchParams.get('includeTemplates'),
      );
      const asOf = new Date();
      const asOfYmd = formatCalendarDate(asOf);
      const fetchWindow = resolveLiquidityFetchWindow(asOfYmd);
      const until = untilParam
        ? parseCalendarDate(untilParam)
        : monthKeyToUntilDate(fetchWindow.toMonthKey);

      if (Number.isNaN(until.getTime())) {
        return NextResponse.json(
          { error: 'Parámetro "until" inválido (usa YYYY-MM-DD).' },
          { status: 400 },
        );
      }

      const input = {
        ownerFilter: context.ownerFilter,
        asOf,
        until,
        fromMonthKey: fetchWindow.fromMonthKey,
        omitZeroObligations: omitZeroParam ?? true,
        stressCyclePercent,
        includeUnpaidExpenses: includeUnpaid ?? true,
        includeExpenseTemplates: includeTemplates ?? true,
      };
      const wantsPanel = format !== 'csv' && searchParams.get('view') === 'panel';
      const { projection, panel } = wantsPanel
        ? await getLiquidityPanel(input)
        : { projection: await getLiquidityProjection(input), panel: null };

      const ownerType = context.ownerType;
      const ownerId = context.ownerId;
      logFinanceEvent(
        'info',
        'finance.liquidity_projection.computed',
        {
          owner_type: ownerType,
          owner_id: ownerId,
          duration_ms: Date.now() - started,
          milestone_count: projection.milestones.length,
          obligation_lines: projection.milestones.reduce(
            (n, m) => n + m.obligations.length,
            0,
          ),
          format,
        },
        request,
      );

      if (format === 'csv') {
        const csv = liquidityProjectionToCsv(projection);
        const filename = `liquidez-${projection.as_of}-${projection.until}.csv`;
        return new NextResponse(csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${filename}"`,
          },
        });
      }

      return NextResponse.json(panel ?? projection, { status: 200 });
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'INVALID_HORIZON') {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: 400 },
      );
    }
    console.error('liquidity-projection:', error);
    return NextResponse.json(
      { error: 'No se pudo calcular la proyección de liquidez.' },
      { status: 500 },
    );
  }
}
