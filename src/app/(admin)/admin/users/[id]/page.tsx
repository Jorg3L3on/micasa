import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { AdminListCard, AdminListRow } from '@/components/admin/AdminListCard';
import { AdminSetTempPasswordDialog } from '@/components/admin/AdminSetTempPasswordDialog';
import { GlassCard } from '@/components/glass/GlassCard';
import { StatusChip } from '@/components/glass/StatusChip';
import { Money } from '@/components/money';
import { ENUM_VALUE_LABELS } from '@/lib/audit/labels';
import { formatDisplayDate, formatStoredDateOnly } from '@/lib/calendar-dates';
import {
  buildAdminRecentActivity,
  getAdminUserDetail,
} from '@/lib/server/admin/users';

/** Loan statuses the activity log does not name. */
const EXTRA_LABELS: Record<string, string> = {
  PAID_OFF: 'Liquidado',
  PAUSED: 'En pausa',
  CANCELLED: 'Cancelado',
};

const enumLabel = (value: string): string =>
  EXTRA_LABELS[value] ?? ENUM_VALUE_LABELS[value] ?? value;

/** "Coche · PAID" → "Coche · Pagado". */
const readableSummary = (summary: string): string =>
  summary.replace(/ · ([A-Z_]+)$/, (_, value: string) => ` · ${enumLabel(value)}`);

type AdminUserDetailPageProps = {
  params: Promise<{ id: string }>;
};

export async function generateMetadata({
  params,
}: AdminUserDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const userId = Number(id);
  if (!Number.isFinite(userId)) return { title: 'Usuario' };

  const user = await getAdminUserDetail(userId);
  return { title: user?.name ?? 'Usuario' };
}

export default async function AdminUserDetailPage({
  params,
}: AdminUserDetailPageProps) {
  const { id } = await params;
  const userId = Number(id);
  if (!Number.isFinite(userId)) notFound();

  const user = await getAdminUserDetail(userId);
  if (!user) notFound();

  const recentActivity = await buildAdminRecentActivity(userId, 50);

  return (
    <div className="space-y-5" role="region" aria-label={`Usuario ${user.name}`}>
      <Link
        href="/admin"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Usuarios
      </Link>

      <GlassCard as="div" className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-title break-words text-foreground">{user.name}</h1>
          <p className="mt-0.5 text-sm break-all text-muted-foreground">{user.email}</p>
          <p className="mt-1 text-caption text-muted-foreground">
            Alta {formatDisplayDate(formatStoredDateOnly(user.created_at))} · ID {user.id}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <StatusChip tone={user.active ? 'success' : 'overdue'}>
              {user.active ? 'Activo' : 'Inactivo'}
            </StatusChip>
            <StatusChip tone="neutral">
              {user.onboarding_completed ? 'Primeros pasos listos' : 'Primeros pasos sin terminar'}
            </StatusChip>
            {user.is_admin ? <StatusChip tone="neutral">Admin</StatusChip> : null}
          </div>
        </div>
        <AdminSetTempPasswordDialog
          userId={user.id}
          userName={user.name}
          userEmail={user.email}
        />
      </GlassCard>

      <AdminListCard title="Casas" icon="houses" emptyText="No pertenece a ninguna casa.">
        {user.memberships.map((m) => (
          <AdminListRow
            key={`${m.house_id}-${m.role}`}
            title={m.house_name}
            trailing={<StatusChip tone="neutral">{enumLabel(m.role)}</StatusChip>}
          />
        ))}
      </AdminListCard>

      <AdminListCard title="Billeteras" icon="wallets" emptyText="Sin billeteras.">
        {user.wallets.map((w) => (
          <AdminListRow
            key={w.id}
            title={w.name}
            detail={`${enumLabel(w.type)}${w.active ? '' : ' · Inactiva'}`}
            trailing={<Money value={w.amount} tone="neutral" className="font-bold" />}
          />
        ))}
      </AdminListCard>

      <AdminListCard title="Quincenas recientes" icon="fortnights" emptyText="Sin quincenas.">
        {user.fortnights.map((f) => (
          <AdminListRow
            key={f.id}
            title={f.label}
            detail={`${enumLabel(f.period)} · ${f.month}/${f.year}`}
            trailing={
              <StatusChip tone="neutral">{f.closed ? 'Cerrada' : 'Abierta'}</StatusChip>
            }
          />
        ))}
      </AdminListCard>

      <AdminListCard title="Préstamos" icon="loans" emptyText="Sin préstamos.">
        {user.loans.map((l) => (
          <AdminListRow
            key={l.id}
            title={l.name}
            detail={[l.lender, enumLabel(l.status)].filter(Boolean).join(' · ')}
            trailing={<Money value={l.principal_amount} tone="neutral" className="font-bold" />}
          />
        ))}
      </AdminListCard>

      <AdminListCard
        title="Actividad reciente"
        subtitle="Hasta 50 movimientos. Los cambios completos están en Auditoría."
        icon="activity"
        emptyText="Sin movimientos recientes."
      >
        {recentActivity.map((event) => (
          <AdminListRow
            key={event.id}
            title={event.summary ? readableSummary(event.summary) : event.label}
            detail={`${event.summary ? `${event.label} · ` : ''}${formatDisplayDate(
              formatStoredDateOnly(event.at),
            )}`}
            trailing={
              event.amount != null ? (
                <Money value={event.amount} tone="neutral" className="font-bold" />
              ) : undefined
            }
          />
        ))}
      </AdminListCard>
    </div>
  );
}
