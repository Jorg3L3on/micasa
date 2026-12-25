'use client';

import { startTransition, useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronDown,
  ChevronsUpDown,
  Home,
  LogOut,
  Plus,
  User,
  UserRound,
} from 'lucide-react';
import { signOut, useSession } from 'next-auth/react';
import { useFinanceContext } from '@/context/finance-context';
import {
  CreateHouseDialog,
  type CreatedHouse,
} from '@/components/create-house-dialog';
import { TOOLBAR_GLASS_PILL } from '@/components/toolbar-glass';
import { SidebarGlyph } from '@/components/sidebar-glyph';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { bumpDataVersion } from '@/lib/api/data-version';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';

/**
 * Placeholder con la misma envoltura que el botón real pero sin DropdownMenu ni useId de Radix.
 * Evita mismatch de hidratación cuando la sesión no existe en el SSR pero sí en el primer paint del cliente.
 */
export const TeamSwitcherShell = ({
  variant = 'default',
}: {
  variant?: 'default' | 'header';
}) =>
  variant === 'header' ? (
    <div
      className="h-10 w-40 animate-pulse rounded-full bg-muted"
      aria-hidden
    />
  ) : (
  <SidebarMenu>
    <SidebarMenuItem>
      <div
        className="peer/menu-button flex h-12 w-full items-center gap-2.5 overflow-hidden rounded-xl border border-transparent p-2 text-left outline-none ring-sidebar-ring transition-[width,height,padding] focus-visible:ring-2"
        aria-hidden
      >
        <div className="size-7 shrink-0 animate-pulse rounded-lg bg-black/[0.06] dark:bg-white/[0.08]" />
        <div className="grid min-w-0 flex-1 gap-1 group-data-[collapsible=icon]:hidden">
          <div className="h-3.5 w-30 max-w-full animate-pulse rounded bg-muted" />
          <div className="h-3 w-24 max-w-full animate-pulse rounded bg-muted" />
        </div>
      </div>
    </SidebarMenuItem>
  </SidebarMenu>
  );

const contextItemClass = (active: boolean) =>
  cn(
    'gap-2 rounded-lg p-2',
    active &&
      'bg-primary/10 font-medium text-foreground dark:bg-white/[0.07] dark:text-white',
  );

const TEAM_SWITCHER_TRIGGER_CLASS = [
  'border border-transparent bg-transparent shadow-none',
  'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
  'dark:hover:bg-white/[0.05] dark:hover:text-white',
  'data-[state=open]:border-black/[0.08] data-[state=open]:bg-white/80',
  'data-[state=open]:shadow-panel',
  'dark:data-[state=open]:border-white/20 dark:data-[state=open]:bg-white/[0.10]',
  'dark:data-[state=open]:text-white',
  'dark:data-[state=open]:shadow-panel',
  'ring-0 outline-none focus:outline-none focus-visible:outline-none focus-visible:ring-0',
  'group-data-[collapsible=icon]:size-9! group-data-[collapsible=icon]:p-1!',
].join(' ');

export function TeamSwitcher({
  variant = 'default',
  accountHref,
}: {
  variant?: 'default' | 'header';
  /** When set, the menu lists "Cuenta" above "Cerrar sesión". */
  accountHref?: string;
}) {
  const [clientReady, setClientReady] = useState(false);
  const { isMobile } = useSidebar();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const { context, setUserContext, setHouseContext } = useFinanceContext();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Avoid rendering context-dependent controls before hydration.
    setClientReady(true);
  }, []);

  const pushUrlWithOwnerContext = useCallback(
    (ownerType: 'user' | 'house', ownerId: number) => {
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
    [pathname, router, searchParams],
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [houses, setHouses] = useState<CreatedHouse[]>(
    session?.user?.houses ?? [],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Keep local house list in sync with session changes.
    setHouses(session?.user?.houses ?? []);
  }, [session?.user?.houses]);

  useEffect(() => {
    if (!session?.user?.id) return;
    const loadHouses = async () => {
      try {
        const list = await clientFetchFromApi<CreatedHouse[]>('/api/houses');
        setHouses(list);
      } catch {
        // Keep current state on error (e.g. session houses)
      }
    };
    loadHouses();
  }, [session?.user?.id]);

  const currentHouse =
    context.type === 'house' ? houses.find((h) => h.id === context.id) : null;

  const displayLabel =
    context.type === 'user'
      ? (session?.user?.name ?? 'Personal')
      : (currentHouse?.name ?? 'Casa');
  const DisplayIcon = context.type === 'user' ? User : Home;
  const isPersonalActive = context.type === 'user';

  const handleCreateHouse = useCallback(() => {
    setCreateOpen(true);
  }, []);

  const handleHouseCreated = useCallback(
    (house: CreatedHouse) => {
      setHouses((prev) => [...prev, house]);
      setHouseContext(house.id);
      pushUrlWithOwnerContext('house', house.id);
    },
    [setHouseContext, pushUrlWithOwnerContext],
  );

  if (!clientReady || !session?.user) {
    return <TeamSwitcherShell variant={variant} />;
  }

  const userId = Number(session.user.id);

  const menu = (
    <>
      <DropdownMenuLabel className="text-muted-foreground text-xs">
        Personal
      </DropdownMenuLabel>
      <DropdownMenuItem
        className={contextItemClass(isPersonalActive)}
        aria-current={isPersonalActive ? 'true' : undefined}
        onClick={() => {
          setUserContext(userId);
          pushUrlWithOwnerContext('user', userId);
        }}
      >
        <SidebarGlyph icon={User} active={isPersonalActive} size="sm" />
        {session.user.name}
      </DropdownMenuItem>

      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-muted-foreground text-xs">
        Casas
      </DropdownMenuLabel>
      {houses.map((house) => {
        const isHouseActive =
          context.type === 'house' && house.id === context.id;
        return (
          <DropdownMenuItem
            key={house.id}
            className={contextItemClass(isHouseActive)}
            aria-current={isHouseActive ? 'true' : undefined}
            onClick={() => {
              setHouseContext(house.id);
              pushUrlWithOwnerContext('house', house.id);
            }}
          >
            <SidebarGlyph icon={Home} active={isHouseActive} size="sm" />
            {house.name}
          </DropdownMenuItem>
        );
      })}
      <DropdownMenuItem className="gap-2 p-2" onClick={handleCreateHouse}>
        <SidebarGlyph icon={Plus} size="sm" />
        <div className="text-muted-foreground font-medium">Agregar casa</div>
      </DropdownMenuItem>

      <DropdownMenuSeparator />
      {accountHref ? (
        <DropdownMenuItem onClick={() => router.push(accountHref)}>
          <UserRound data-icon="inline-start" />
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
        <LogOut data-icon="inline-start" />
        Cerrar sesión
      </DropdownMenuItem>
    </>
  );

  const dialog = (
    <CreateHouseDialog
      open={createOpen}
      onOpenChange={setCreateOpen}
      onCreated={handleHouseCreated}
    />
  );

  if (variant === 'header') {
    return (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={TOOLBAR_GLASS_PILL}
            aria-label={`Contexto: ${displayLabel}`}
            title={displayLabel}
          >
            <DisplayIcon
              className="size-[1.15rem] shrink-0"
              strokeWidth={1.75}
              aria-hidden
            />
            <span className="min-w-0 max-w-[14rem] truncate text-sm font-semibold tracking-tight">
              {displayLabel}
            </span>
            <ChevronDown
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="z-50 min-w-56 rounded-xl border-border/60 dark:border-white/[0.08] dark:bg-popover/95 dark:backdrop-blur-xl"
            align="start"
            side="bottom"
            sideOffset={8}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
            }}
          >
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
        {dialog}
      </>
    );
  }

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton
                size="lg"
                className={TEAM_SWITCHER_TRIGGER_CLASS}
                aria-label={`Contexto: ${displayLabel}`}
                title={displayLabel}
                tooltip={displayLabel}
              >
                <SidebarGlyph icon={DisplayIcon} />
                <div className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                  <span
                    className="truncate font-[family-name:var(--font-display)] text-sm font-semibold tracking-tight"
                    title={displayLabel}
                  >
                    {displayLabel}
                  </span>
                  <span className="truncate text-caption text-muted-foreground">
                    {context.type === 'user' ? 'Finanzas personales' : 'Casa'}
                  </span>
                </div>
                <ChevronsUpDown className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-xl border-border/60 dark:border-white/[0.08] dark:bg-popover/95 dark:backdrop-blur-xl"
              align="start"
              side={isMobile ? 'bottom' : 'right'}
              sideOffset={4}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
              }}
            >
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
      {dialog}
    </>
  );
}
