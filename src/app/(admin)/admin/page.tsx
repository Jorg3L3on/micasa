import Link from 'next/link';
import { ChevronRight, Search, SearchX, Users } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { StatusChip } from '@/components/glass/StatusChip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDisplayDate, formatStoredDateOnly } from '@/lib/calendar-dates';
import { searchAdminUsers } from '@/lib/server/admin/users';

const MAX_USERS = 50;

type AdminHomePageProps = {
  searchParams: Promise<{ q?: string }>;
};

export default async function AdminHomePage({
  searchParams,
}: AdminHomePageProps) {
  const { q } = await searchParams;
  const users = await searchAdminUsers({ q, take: MAX_USERS });

  return (
    <div className="space-y-5" role="region" aria-label="Usuarios">
      <div>
        <h1 className="text-title text-foreground">Usuarios</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Busca por nombre o correo para dar soporte o recuperar un acceso.
        </p>
      </div>

      <form
        method="get"
        className="flex items-center gap-2"
        role="search"
        aria-label="Buscar usuarios"
      >
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            name="q"
            type="search"
            defaultValue={q ?? ''}
            placeholder="Nombre o correo…"
            className="h-11 rounded-xl pl-9"
            aria-label="Nombre o correo"
            maxLength={200}
          />
        </div>
        <Button type="submit" className="h-11 shrink-0 px-5">
          Buscar
        </Button>
      </form>

      {users.length === 0 ? (
        <PageState
          kind="empty"
          icon={SearchX}
          title="No hay usuarios que coincidan"
          description="Prueba con otra parte del nombre o del correo."
          action={q ? { label: 'Ver todos', href: '/admin' } : undefined}
        />
      ) : (
        <GlassCard
          flush
          icon={Users}
          title={q ? `Resultados de “${q}”` : 'Cuentas recientes'}
          subtitle={
            users.length === MAX_USERS
              ? `Las ${MAX_USERS} más nuevas; busca para ver otras`
              : `${users.length} ${users.length === 1 ? 'cuenta' : 'cuentas'}`
          }
        >
          <ul className="divide-y divide-border/60 border-t border-border/60">
            {users.map((user) => (
              <li key={user.id}>
                <Link
                  href={`/admin/users/${user.id}`}
                  className="flex min-h-16 items-center gap-3 px-3 py-2.5 transition-colors outline-none hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.06] sm:px-4"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
                    <p className="truncate text-caption text-muted-foreground">{user.email}</p>
                    <p className="text-caption text-muted-foreground">
                      Alta {formatDisplayDate(formatStoredDateOnly(user.created_at))}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row">
                    {user.active ? null : <StatusChip tone="overdue">Inactivo</StatusChip>}
                    {user.onboarding_completed ? null : (
                      <StatusChip tone="neutral">Sin terminar</StatusChip>
                    )}
                    {user.is_admin ? <StatusChip tone="neutral">Admin</StatusChip> : null}
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </GlassCard>
      )}
    </div>
  );
}
