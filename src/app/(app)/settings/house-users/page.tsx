'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { MoreHorizontal, UserMinus, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import { PageState } from '@/components/glass/PageState';
import { StatusChip } from '@/components/glass/StatusChip';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayErrorBanner,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { HOUSE_ROLE_LABEL, type HouseRoleName } from '@/components/settings/house-role';
import { withSettingsOwnerQuery } from '@/components/settings/settings-nav';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useFinanceContext } from '@/context/finance-context';
import { useRegisterToolbarActions } from '@/context/toolbar-actions-context';
import { clientFetchFromApi, type ClientApiError } from '@/lib/api/client-fetch';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import { normalizeRegisterEmail } from '@/schemas/auth.schema';

type Member = { id: number; name: string; email: string; role: HouseRoleName };
type MembersResponse = { users: Member[]; role: HouseRoleName };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ADD_ERROR_BY_STATUS: Record<number, string> = {
  400: 'No hay una cuenta de MiCasa con ese correo. Pídele que se registre primero.',
  403: 'Solo el dueño puede agregar miembros.',
  409: 'Esa persona ya es miembro de esta casa.',
};

const addErrorMessage = (error: unknown): string =>
  ADD_ERROR_BY_STATUS[(error as ClientApiError).status ?? 0] ??
  'No se pudo agregar. Revisa tu conexión e inténtalo de nuevo.';

const AddMemberForm = ({
  onAdd,
  busy,
}: {
  onAdd: (email: string) => Promise<void>;
  busy: boolean;
}) => {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const normalized = normalizeRegisterEmail(email);
    setApiError(null);
    if (!EMAIL_PATTERN.test(normalized)) {
      setFieldError(
        normalized ? 'Escribe un correo válido, por ejemplo nombre@ejemplo.com' : 'Escribe su correo electrónico',
      );
      return;
    }
    try {
      await onAdd(normalized);
    } catch (error) {
      setApiError(addErrorMessage(error));
    }
  };

  return (
    <form onSubmit={handleSubmit} aria-busy={busy} className="flex flex-col gap-4" noValidate>
      {apiError ? <OverlayErrorBanner>{apiError}</OverlayErrorBanner> : null}
      <div className="space-y-1.5">
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <GroupedRow label="Correo" htmlFor="add-member-email">
            <Input
              id="add-member-email"
              name="email"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="off"
              autoFocus
              enterKeyHint="done"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setFieldError(null);
              }}
              placeholder="nombre@ejemplo.com"
              disabled={busy}
              className={OVERLAY_ROW_INPUT_CLASS}
              aria-invalid={!!fieldError}
              aria-describedby={fieldError ? 'add-member-email-error' : 'add-member-hint'}
            />
          </GroupedRow>
        </div>
        {fieldError ? (
          <p id="add-member-email-error" className="px-1 text-sm text-destructive" role="alert">
            {fieldError}
          </p>
        ) : null}
      </div>
      <p id="add-member-hint" className="px-1 text-xs leading-snug text-muted-foreground">
        Necesita tener cuenta en MiCasa. Entra a la casa en cuanto lo agregas, sin aceptar una invitación, y verá
        todas sus finanzas.
      </p>
      <Button type="submit" disabled={busy} aria-busy={busy} className={OVERLAY_PRIMARY_BUTTON_CLASS}>
        {busy ? 'Agregando…' : 'Agregar miembro'}
      </Button>
    </form>
  );
};

/** Another house starts from its own loading state. */
export default function HouseMembersPage() {
  const { context } = useFinanceContext();
  return <MembersView key={`${context.type}-${context.id}`} />;
}

function MembersView() {
  const router = useRouter();
  const { context } = useFinanceContext();
  const { data: session } = useSession();
  const myUserId = Number(session?.user?.id) || null;
  const isHouse = context.type === 'house';
  // Before the saved context loads it is the account with id 0: not a reason to leave.
  const isContextReady = context.id > 0;

  const [members, setMembers] = useState<Member[]>([]);
  const [role, setRole] = useState<HouseRoleName>('member');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Member | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const isOwner = isHouse && role === 'owner' && !loading && !loadFailed;
  const ownerCount = members.filter((member) => member.role === 'owner').length;

  useEffect(() => {
    if (isContextReady && !isHouse) {
      router.replace(withSettingsOwnerQuery('/settings/account', context));
    }
  }, [isContextReady, isHouse, context, router]);

  const loadMembers = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const data = await clientFetchFromApi<MembersResponse>('/api/house-users', undefined, context);
      if (request !== requestRef.current) return;
      setMembers(data.users);
      setRole(data.role);
      setLoadFailed(false);
    } catch {
      if (request === requestRef.current) setLoadFailed(true);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    if (isHouse) void loadMembers();
  }, [isHouse, loadMembers]);

  const handleRetry = () => {
    setLoading(true);
    setLoadFailed(false);
    void loadMembers();
  };

  const handleAdd = async (email: string) => {
    setAdding(true);
    try {
      await clientFetchFromApi('/api/house-users', { method: 'POST', body: JSON.stringify({ email }) }, context);
      setAddOpen(false);
      toast.success('Miembro agregado a la casa');
      void loadMembers();
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async () => {
    if (!removeTarget) return;
    setRemoveError(null);
    try {
      await clientFetchFromApi(`/api/house-users/${removeTarget.id}`, { method: 'DELETE' }, context);
      setRemoveOpen(false);
      toast.success(`${removeTarget.name} ya no es miembro de la casa`);
      await loadMembers();
    } catch (error) {
      setRemoveError(error instanceof Error ? error.message : 'No se pudo quitar al miembro');
    }
  };

  const openAdd = useCallback(() => setAddOpen(true), []);
  const primaryActionIcon = useMemo(() => <UserPlus data-icon="inline-start" />, []);
  useRegisterToolbarActions({
    primaryAction: isOwner
      ? { label: PAGE_CREATE_ACTION.invite.label, onClick: openAdd, icon: primaryActionIcon }
      : null,
  });

  if (!isHouse || loading) {
    return (
      <div aria-busy="true" aria-label="Cargando miembros" className="max-w-2xl">
        <PanelCardSkeleton bodyClassName="h-32" />
      </div>
    );
  }

  if (loadFailed) {
    return (
      <PageState
        kind="error"
        title="No se pudieron cargar los miembros"
        description="Revisa tu conexión e inténtalo de nuevo."
        onRetry={handleRetry}
      />
    );
  }

  return (
    <>
      <GlassCard
        className="max-w-2xl"
        title="Miembros"
        subtitle={isOwner ? 'Quién ve y registra en esta casa.' : 'Solo el dueño puede agregar o quitar miembros.'}
        icon={Users}
      >
        <GlassInset as="ul" className="divide-y divide-border/40 overflow-hidden p-0">
          {members.map((member) => {
            const isMe = member.id === myUserId;
            const isLastOwner = member.role === 'owner' && ownerCount <= 1;
            return (
              <li key={member.id} className="flex min-h-16 items-center gap-3 py-2 pr-1.5 pl-3">
                <span
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground"
                  aria-hidden
                >
                  {member.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    <p className="min-w-0 text-sm font-medium break-words text-foreground">
                      {member.name}
                      {isMe ? <span className="font-normal text-muted-foreground"> (tú)</span> : null}
                    </p>
                    <StatusChip tone={member.role === 'owner' ? 'info' : 'neutral'}>
                      {HOUSE_ROLE_LABEL[member.role]}
                    </StatusChip>
                  </div>
                  <p className="text-xs break-all text-muted-foreground">{member.email}</p>
                </div>
                {isOwner && !isMe && !isLastOwner ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11 shrink-0"
                        aria-label={`Más acciones para ${member.name}`}
                      >
                        <MoreHorizontal className="size-4" aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => {
                          setRemoveTarget(member);
                          setRemoveError(null);
                          setRemoveOpen(true);
                        }}
                      >
                        <UserMinus className="size-4" aria-hidden /> Quitar de la casa
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </li>
            );
          })}
        </GlassInset>
      </GlassCard>

      <ResponsiveOverlay
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Agregar miembro"
        description="Agrega a alguien a esta casa con el correo de su cuenta de MiCasa."
        busy={adding}
      >
        <AddMemberForm onAdd={handleAdd} busy={adding} />
      </ResponsiveOverlay>

      <ConfirmDeleteDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        onConfirm={handleRemove}
        title="Quitar de la casa"
        description="Dejará de ver esta casa y sus finanzas. Lo que ya registró se queda."
        itemName={removeTarget ? `${removeTarget.name} · ${removeTarget.email}` : undefined}
        error={removeError}
        confirmLabel="Quitar"
        loadingLabel="Quitando…"
      />
    </>
  );
}
