'use client';

import { useState } from 'react';
import { Download, FileText, Undo2 } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { Button } from '@/components/ui/button';
import { STATEMENT_IMPORT_PROVIDER_LABELS } from '@/lib/finance/statement-import-providers';
import { formatCurrency, formatDate } from '@/lib/utils';
import type { CreditCardStatementImportListItem } from '@/types/catalog';

/** Imports shown before "Ver N más". */
const VISIBLE_ROWS = 4;

const providerLabel = (provider: string) =>
  (STATEMENT_IMPORT_PROVIDER_LABELS as Record<string, string>)[provider] ?? provider;

const periodLabel = ({ period_start, period_end }: CreditCardStatementImportListItem) =>
  period_start && period_end
    ? `${formatDate(period_start.slice(0, 10))} – ${formatDate(period_end.slice(0, 10))}`
    : 'Sin periodo';

type CreditCardStatementImportsCardProps = {
  imports: CreditCardStatementImportListItem[];
  onDownload: (importId: number) => void;
  onRollback: (importId: number) => void;
};

/**
 * Statements imported while the app could read PDFs, from every period: the
 * cycle ledger only shows the one of its own cut. New ones cannot be added.
 */
export const CreditCardStatementImportsCard = ({
  imports,
  onDownload,
  onRollback,
}: CreditCardStatementImportsCardProps) => {
  const [showAll, setShowAll] = useState(false);
  if (imports.length === 0) return null;
  const hiddenCount = Math.max(imports.length - VISIBLE_ROWS, 0);

  return (
    <GlassCard
      icon={FileText}
      title="Estados de cuenta importados"
      subtitle="Puedes descargar el PDF guardado o revertir la importación."
    >
      <ul className="divide-y divide-border/40">
        {(showAll ? imports : imports.slice(0, VISIBLE_ROWS)).map((row) => {
          const period = periodLabel(row);
          return (
            <li key={row.id} className="flex items-center gap-2 px-1 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{period}</p>
                <p className="text-xs text-muted-foreground">
                  {providerLabel(row.provider)} · {row.expense_count} gasto
                  {row.expense_count === 1 ? '' : 's'}
                  {row.total_due != null ? ` · ${formatCurrency(row.total_due)}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center">
                {row.has_file ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    onClick={() => onDownload(row.id)}
                    aria-label={`Descargar PDF: ${period}`}
                  >
                    <Download className="size-4" aria-hidden />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 text-muted-foreground hover:text-destructive"
                  onClick={() => onRollback(row.id)}
                  aria-label={`Revertir importación: ${period}`}
                >
                  <Undo2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {hiddenCount > 0 ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3 h-11 w-full rounded-xl"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Ver menos' : `Ver ${hiddenCount} más`}
        </Button>
      ) : null}
    </GlassCard>
  );
};
