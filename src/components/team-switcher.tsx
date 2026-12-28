'use client';

import { startTransition, useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronDown,
  ChevronsUpDown,
  Home,
  LogOut,
  Plus,
  User,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { signOut, useSession } from 'next-auth/react';
import {
  CreateHouseDialog,
  type CreatedHouse,
} from '@/components/create-house-dialog';
import {
  AURA_TAB_INDICATOR_CLASS,
  MONTHLY_ICON_PILL_CLASS,
  PANEL_INSET_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import { TOOLBAR_GLASS_ICON, TOOLBAR_GLASS_PILL } from '@/components/toolbar-glass';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAppShell } from '@/context/app-shell-context';
import { useFinanceContext } from '@/context/finance-context';
import { useClientMounted } from '@/hooks/use-client-mounted';
import { bumpDataVersion } from '@/lib/api/data-version';
import { cn } from '@/lib/utils';

/** `header`: pill with the name. `compact`: round button on phones. `card`: first row of Más. */
type TeamSwitcherVariant = 'header' | 'compact' | 'card';

const SHELL_CLASS: Record<TeamSwitcherVariant, string> = {
  header: 'h-10 w-40 rounded-full',
  compact: 'size-11 rounded-full',
  card: 'h-16 w-full rounded-xl',
};

/** Same size as the real control, without the session or the menu. */
export const TeamSwitcherShell = ({
  variant = 'header',
}: {
  variant?: TeamSwitcherVariant;
}) => (
  <div
    className={cn('shrink-0 animate-pulse bg-foreground/[0.07]', SHELL_CLASS[variant])}
    aria-hidden
  />
);

/** Changes the owner everywhere: provider, storage and URL. */
const useSwitchOwner = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { setUserContext, setHouseContext } = useFinanceContext();

  return useCallback(
    (ownerType: 'user' | 'house', ownerId: number) => {
      if (ownerType === 'user') setUserContext(ownerId);
      else setHouseContext(ownerId);
      const params = new URLSearchParams(searchParams.toString());
      params.set('ownerType', ownerType);
      params.set('ownerId', String(ownerId));
      const href = `${pathname}?${params.toString()}`;
      // Do not call router.refresh() here: it races with push and can keep
      // the previous searchParams (and Panel financiero payload) on screen.
      startTransition(() => {
        router.push(href);
      });
    },
    [pathname, router, searchParams, setHouseContext, setUserContext],
  );
};

const ContextGlyph = ({ icon: Icon, active }: { icon: LucideIcon; active: boolean }) => (
  <span
    className={cn(
      'flex size-7 shrink-0 items-center justify-center rounded-lg',
      active ? 'bg-primary' : 'bg-foreground/[0.07]',
    )}
    aria-hidden
  >
    {/* The menu colors its icons: the color has to be on the icon itself. */}
    <Icon className={cn('size-4', active ? 'text-white' : 'text-foreground')} strokeWidth={1.75} />
  </span>
);

const ContextItem = ({
  icon,
  label,
  active,
  onSelect,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onSelect: () => void;
}) => (
  <DropdownMenuItem
    className={cn(active && 'bg-foreground/[0.06] font-medium')}
    aria-current={active ? 'true' : undefined}
    onClick={onSelect}
  >
    <ContextGlyph icon={icon} active={active} />
    <span className="min-w-0 truncate" title={label}>
      {label}
    </span>
  </DropdownMenuItem>
);

export function TeamSwitcher({
  variant = 'header',
  accountHref,
}: {
  variant?: TeamSwitcherVariant;
  /** When set, the menu lists "Cuenta" above "Cerrar sesión". */
  accountHref?: string;
}) {
  const mounted = useClientMounted();
  const router = useRouter();
  const { data: session } = useSession();
  const { context } = useFinanceContext();
  const { houses, setCreateHouseOpen, setMoreOpen } = useAppShell();
  const switchOwner = useSwitchOwner();

  if (!mounted || !session?.user) {
    return <TeamSwitcherShell variant={variant} />;
  }

  const userId = Number(session.user.id);
  const userName = session.user.name ?? 'Personal';
  const isPersonal = context.type === 'user';
  const displayLabel = isPersonal
    ? userName
    : (houses.find((house) => house.id === context.id)?.name ?? 'Casa');
  const DisplayIcon = isPersonal ? User : Home;
  const triggerLabel = `Contexto: ${displayLabel}`;

  return (
    <DropdownMenu>
      {variant === 'header' ? (
        <DropdownMenuTrigger
          className={TOOLBAR_GLASS_PILL}
          aria-label={triggerLabel}
          title={displayLabel}
        >
          <DisplayIcon className="size-[1.15rem] shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="max-w-[14rem] min-w-0 truncate text-sm font-semibold tracking-tight">
            {displayLabel}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
      ) : variant === 'compact' ? (
        <DropdownMenuTrigger
          className={cn(
            TOOLBAR_GLASS_ICON,
            'flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
          )}
          aria-label={triggerLabel}
        >
          <DisplayIcon strokeWidth={1.75} aria-hidden />
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          className={cn(
            PANEL_INSET_CLASS,
            'flex min-h-16 w-full min-w-0 items-center gap-3 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          )}
          aria-label={triggerLabel}
        >
          <span
            className={cn(MONTHLY_ICON_PILL_CLASS, AURA_TAB_INDICATOR_CLASS, 'size-10')}
            aria-hidden
          >
            <DisplayIcon className="size-5" strokeWidth={1.75} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{displayLabel}</span>
            <span className="block truncate text-caption text-muted-foreground">
              {isPersonal ? 'Finanzas personales' : 'Casa'}
            </span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        className={variant === 'card' ? 'w-(--radix-dropdown-menu-trigger-width)' : 'w-64'}
        align="start"
        side="bottom"
        sideOffset={8}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <DropdownMenuLabel className="text-xs text-muted-foreground">Personal</DropdownMenuLabel>
        <ContextItem
          icon={User}
          label={userName}
          active={isPersonal}
          onSelect={() => switchOwner('user', userId)}
        />
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">Casas</DropdownMenuLabel>
        {houses.map((house) => (
          <ContextItem
            key={house.id}
            icon={Home}
            label={house.name}
            active={!isPersonal && house.id === context.id}
            onSelect={() => switchOwner('house', house.id)}
          />
        ))}
        <DropdownMenuItem
          onClick={() => {
            setMoreOpen(false);
            setCreateHouseOpen(true);
          }}
        >
          <ContextGlyph icon={Plus} active={false} />
          <span className="font-medium text-muted-foreground">Agregar casa</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {accountHref ? (
          <DropdownMenuItem onClick={() => router.push(accountHref)}>
            <span className="flex size-7 shrink-0 items-center justify-center">
              <UserRound className="size-4" aria-hidden />
            </span>
            Cuenta
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          variant="destructive"
          onClick={() => {
            bumpDataVersion();
            void signOut({ callbackUrl: '/login' });
          }}
        >
          <span className="flex size-7 shrink-0 items-center justify-center">
            <LogOut className="size-4 text-destructive" aria-hidden />
          </span>
          Cerrar sesión
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Lives outside Más and the menu, which are closed by the time it opens. */
export const CreateHouseHost = () => {
  const { addHouse, createHouseOpen, setCreateHouseOpen } = useAppShell();
  const switchOwner = useSwitchOwner();

  const handleCreated = (house: CreatedHouse) => {
    addHouse(house);
    switchOwner('house', house.id);
  };

  return (
    <CreateHouseDialog
      open={createHouseOpen}
      onOpenChange={setCreateHouseOpen}
      onCreated={handleCreated}
    />
  );
};
