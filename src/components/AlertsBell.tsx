'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AlertCircle, AlertTriangle, Bell, ChevronRight, Info, X } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { MORE_ROW_CLASS, MoreRowBody } from '@/components/more-row';
import { PageState } from '@/components/glass/PageState';
import { useAppShell } from '@/context/app-shell-context';
import { useIsDockLayout } from '@/hooks/use-dock-layout';
import { STATUS_SOFT_CLASS } from '@/lib/status-tone';
import { cn } from '@/lib/utils';
import { buildOwnerQuery, clientFetchFromApi } from '@/lib/api/client-fetch';
import { useFinanceContext } from '@/context/finance-context';
import type { FinanceContextType } from '@/types/finance-context';
import { useClientMounted } from '@/hooks/use-client-mounted';
import { getAppHomeHref } from '@/lib/fortnight-calendar';

const STORAGE_KEY_BASE = 'micasa-alerts-seen';
const DISMISSED_STORAGE_KEY_BASE = 'micasa-alerts-dismissed';

const storageKeyForContext = (context: FinanceContextType): string => {
  if (context.type === 'user' && context.id === 0) {
    return STORAGE_KEY_BASE;
  }
  return `${STORAGE_KEY_BASE}:${context.type}:${context.id}`;
};

const dismissedStorageKeyForContext = (context: FinanceContextType): string => {
  if (context.type === 'user' && context.id === 0) {
    return DISMISSED_STORAGE_KEY_BASE;
  }
  return `${DISMISSED_STORAGE_KEY_BASE}:${context.type}:${context.id}`;
};

type AlertItem = {
  id?: string;
  type: string;
  title: string;
  description: string;
  severity: 'error' | 'warning' | 'info';
  target?: {
    path: string;
    query?: Record<string, string | number | boolean | undefined>;
  };
  fingerprint?: string;
};

type AlertsResponse = {
  period: { year: number; month: number; period: string };
  alerts: AlertItem[];
};

const severityConfig = {
  error: {
    icon: AlertTriangle,
    iconClass: STATUS_SOFT_CLASS.overdue,
  },
  warning: {
    icon: AlertCircle,
    iconClass: STATUS_SOFT_CLASS.pending,
  },
  info: {
    icon: Info,
    iconClass: STATUS_SOFT_CLASS.info,
  },
};

function getAlertId(
  period: { year: number; month: number; period: string },
  alert: AlertItem,
): string {
  if (alert.fingerprint) return alert.fingerprint;
  return `${period.year}-${period.month}-${period.period}-${alert.type}`;
}

function loadSeenIds(storageKey: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveSeenIds(storageKey: string, ids: Set<string>): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...ids]));
  } catch {
    // ignore
  }
}

function buildAlertHref(
  alert: AlertItem,
  context: FinanceContextType,
): string {
  if (alert.target?.path) {
    const params = new URLSearchParams(buildOwnerQuery(context));
    Object.entries(alert.target.query ?? {}).forEach(([key, value]) => {
      if (value === undefined || value === null) return;
      params.set(key, String(value));
    });
    const query = params.toString();
    return query ? `${alert.target.path}?${query}` : alert.target.path;
  }
  const ownerQs = buildOwnerQuery(context).toString();
  return getAppHomeHref(ownerQs);
}

const AlertsBody = ({
  loading,
  error,
  data,
  alerts,
  period,
  seenIds,
  context,
  onOpenAlert,
  onDismiss,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  data: AlertsResponse | null;
  alerts: AlertItem[];
  period: AlertsResponse['period'] | null;
  seenIds: Set<string>;
  context: FinanceContextType;
  onOpenAlert: (alert: AlertItem) => void;
  onDismiss: (id: string) => void;
  onRetry: () => void;
}) => {
  if (loading && !data) {
    return (
      <div className="space-y-2 py-2" aria-busy="true" aria-label="Cargando alertas">
        <Skeleton className="h-14 w-full rounded-xl" />
        <Skeleton className="h-14 w-full rounded-xl" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <PageState
        kind="error"
        inCard
        title="No se pudieron cargar las alertas"
        description="Revisa tu conexión e intenta de nuevo."
        onRetry={onRetry}
      />
    );
  }

  if (data && alerts.length === 0) {
    return <EmptyState message="No hay alertas en este periodo." className="py-6" />;
  }

  if (!data || !period) return null;

  return (
    <ul className="flex flex-col gap-1" role="list">
      {alerts.map((alert) => {
        const config = severityConfig[alert.severity];
        const Icon = config.icon;
        const id = getAlertId(period, alert);
        const isSeen = seenIds.has(id);
        return (
          <li
            key={id}
            className={cn(
              'flex items-start gap-2 rounded-xl px-2 py-2 text-sm',
              isSeen && 'opacity-70',
            )}
          >
            <Link
              href={buildAlertHref(alert, context)}
              onClick={() => onOpenAlert(alert)}
              className="flex min-w-0 flex-1 items-start gap-2 rounded-lg text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-primary/45"
              aria-label={`Ver alerta: ${alert.title}`}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg',
                  config.iconClass,
                )}
                aria-hidden
              >
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block font-medium leading-tight">{alert.title}</span>
                <span className="block text-caption leading-snug text-muted-foreground">
                  {alert.description}
                </span>
              </span>
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0 text-muted-foreground hover:text-foreground md:size-9"
              aria-label={`Eliminar alerta: ${alert.title}`}
              onClick={() => onDismiss(id)}
            >
              <X className="size-4" aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
};

type AlertsChromeValue = {
  open: boolean;
  setOpen: (next: boolean) => void;
  loading: boolean;
  error: boolean;
  data: AlertsResponse | null;
  alerts: AlertItem[];
  period: AlertsResponse['period'] | null;
  seenIds: Set<string>;
  unseenCount: number;
  context: FinanceContextType;
  onOpenAlert: (alert: AlertItem) => void;
  onDismiss: (id: string) => void;
  onRetry: () => void;
};

const AlertsChromeContext = createContext<AlertsChromeValue | null>(null);

const useAlertsChrome = () => {
  const value = useContext(AlertsChromeContext);
  if (!value) {
    throw new Error('AlertsBell must be used within AlertsChrome');
  }
  return value;
};

/**
 * Owns alert data and the phone sheet, which Más opens as it closes itself.
 */
export function AlertsChrome({ children }: { children: ReactNode }) {
  const { context } = useFinanceContext();
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);

  const seenStorageKey = storageKeyForContext(context);
  const dismissedStorageKey = dismissedStorageKeyForContext(context);

  const fetchAlerts = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await clientFetchFromApi<AlertsResponse>(
        '/api/alerts',
        undefined,
        context,
      );
      setData({ period: res.period, alerts: res.alerts ?? [] });
    } catch {
      setError(true);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    setSeenIds(loadSeenIds(seenStorageKey));
  }, [seenStorageKey]);

  useEffect(() => {
    setDismissedIds(loadSeenIds(dismissedStorageKey));
  }, [dismissedStorageKey]);

  useEffect(() => {
    // id 0 is the provider's placeholder before the owner is known: wait for it.
    if (context.id <= 0) return;
    setData(null);
    fetchAlerts();
  }, [fetchAlerts, context.id]);

  const markSeen = useCallback(
    (id: string) => {
      setSeenIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        saveSeenIds(seenStorageKey, next);
        return next;
      });
    },
    [seenStorageKey],
  );

  const dismissAlert = useCallback(
    (id: string) => {
      setDismissedIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        saveSeenIds(dismissedStorageKey, next);
        return next;
      });
      markSeen(id);
      toast('Alerta eliminada', {
        action: {
          label: 'Deshacer',
          onClick: () =>
            setDismissedIds((prev) => {
              const next = new Set(prev);
              next.delete(id);
              saveSeenIds(dismissedStorageKey, next);
              return next;
            }),
        },
      });
    },
    [dismissedStorageKey, markSeen],
  );

  const period = data?.period ?? null;
  const allAlerts = data?.alerts ?? [];
  const alerts =
    period === null
      ? []
      : allAlerts.filter((a) => !dismissedIds.has(getAlertId(period, a)));
  const unseenCount =
    period === null
      ? 0
      : alerts.filter((a) => !seenIds.has(getAlertId(period, a))).length;

  const handleAlertClick = useCallback(
    (alert: AlertItem) => {
      if (!period) return;
      const id = getAlertId(period, alert);
      markSeen(id);
      setOpen(false);
    },
    [period, markSeen],
  );

  const handleOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (next && (error || !data)) fetchAlerts();
    },
    [error, data, fetchAlerts],
  );

  const value: AlertsChromeValue = {
    open,
    setOpen: handleOpenChange,
    loading,
    error,
    data,
    alerts,
    period,
    seenIds,
    unseenCount,
    context,
    onOpenAlert: handleAlertClick,
    onDismiss: dismissAlert,
    onRetry: fetchAlerts,
  };

  return (
    <AlertsChromeContext.Provider value={value}>
      {children}
      <AlertsMobileSheet />
    </AlertsChromeContext.Provider>
  );
}

const AlertsMobileSheet = () => {
  const isDock = useIsDockLayout();
  const chrome = useAlertsChrome();

  if (!isDock) return null;

  return (
    <ResponsiveOverlay
      open={chrome.open}
      onOpenChange={chrome.setOpen}
      title="Alertas"
      description="Avisos del periodo actual."
      dismissLabel="Cerrar"
    >
      <AlertsBody
        loading={chrome.loading}
        error={chrome.error}
        data={chrome.data}
        alerts={chrome.alerts}
        period={chrome.period}
        seenIds={chrome.seenIds}
        context={chrome.context}
        onOpenAlert={chrome.onOpenAlert}
        onDismiss={chrome.onDismiss}
        onRetry={chrome.onRetry}
      />
    </ResponsiveOverlay>
  );
};

const unseenLabel = (count: number) =>
  count === 1 ? '1 alerta sin ver' : `${count} alertas sin ver`;

const UnseenBadge = ({ count, className }: { count: number; className?: string }) =>
  count > 0 ? (
    <span
      className={cn(
        'flex h-4 min-w-4 items-center justify-center rounded-full bg-status-overdue px-1 text-caption font-semibold text-white tabular-nums dark:text-[#1a0508]',
        className,
      )}
      aria-hidden
    >
      {count > 99 ? '99+' : count}
    </span>
  ) : null;

/** Alerts entry in Más: closes it and opens the alerts sheet. */
export const AlertsMoreRow = () => {
  const { setMoreOpen } = useAppShell();
  const { setOpen, unseenCount } = useAlertsChrome();

  return (
    <button
      type="button"
      className={MORE_ROW_CLASS}
      aria-label={unseenCount > 0 ? `Alertas, ${unseenLabel(unseenCount)}` : 'Alertas'}
      onClick={() => {
        setMoreOpen(false);
        setOpen(true);
      }}
    >
      <MoreRowBody
        icon={Bell}
        label="Alertas"
        trailing={
          <>
            <UnseenBadge count={unseenCount} />
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
          </>
        }
      />
    </button>
  );
};

/** Bell of the desktop rail. */
export function AlertsBell({ className }: { className?: string }) {
  const mounted = useClientMounted();
  const chrome = useAlertsChrome();
  const { unseenCount } = chrome;

  const bellButton = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('relative size-9', className)}
      aria-label={unseenCount > 0 ? `Alertas, ${unseenLabel(unseenCount)}` : 'Alertas'}
      disabled={!mounted}
    >
      <Bell className={cn('size-5', !mounted && 'opacity-60')} aria-hidden />
      <UnseenBadge count={unseenCount} className="absolute -top-0.5 -right-0.5" />
    </Button>
  );

  if (!mounted) return bellButton;

  return (
    <DropdownMenu open={chrome.open} onOpenChange={chrome.setOpen}>
      <DropdownMenuTrigger asChild>{bellButton}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={8}
        className="max-h-[min(50vh,22rem)] w-80 overflow-y-auto p-2"
      >
        <p className="px-2 py-1.5 text-sm font-semibold">Alertas</p>
        <AlertsBody
          loading={chrome.loading}
          error={chrome.error}
          data={chrome.data}
          alerts={chrome.alerts}
          period={chrome.period}
          seenIds={chrome.seenIds}
          context={chrome.context}
          onOpenAlert={chrome.onOpenAlert}
          onDismiss={chrome.onDismiss}
          onRetry={chrome.onRetry}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
