'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';

type PanelRefresh = () => Promise<void>;
/** Resolves `false` when the open screen registered no refresh. */
type RunPanelRefresh = () => Promise<boolean>;

export const PANEL_REFRESH_ERROR =
  'No se pudo refrescar el panel. Recarga si los montos no cambiaron.';

const MonthlyPanelRefreshRegisterContext = createContext<
  (refresh: PanelRefresh | null) => void
>(() => {});

const MonthlyPanelRefreshContext = createContext<RunPanelRefresh>(
  async () => false,
);

export const MonthlyPanelRefreshProvider = ({
  refresh,
  children,
}: {
  refresh: RunPanelRefresh;
  children: ReactNode;
}) => (
  <MonthlyPanelRefreshContext.Provider value={refresh}>
    {children}
  </MonthlyPanelRefreshContext.Provider>
);

/** In-place refetch registered by the open screen. */
export const useMonthlyPanelRefresh = () =>
  useContext(MonthlyPanelRefreshContext);

export const MonthlyPanelRefreshRegisterProvider = ({
  register,
  children,
}: {
  register: (refresh: PanelRefresh | null) => void;
  children: ReactNode;
}) => (
  <MonthlyPanelRefreshRegisterContext.Provider value={register}>
    {children}
  </MonthlyPanelRefreshRegisterContext.Provider>
);

/**
 * The open Panel financiero registers here so saves can refetch its data
 * instead of calling router.refresh(), which remounts the page. Screens that
 * read their data in the browser (Billeteras, Análisis, detail pages) register
 * too: router.refresh() does not run those reads again.
 */
export const useRegisterMonthlyPanelRefresh = (
  refresh: PanelRefresh | null,
) => {
  const register = useContext(MonthlyPanelRefreshRegisterContext);
  const refreshRef = useRef(refresh);

  useEffect(() => {
    refreshRef.current = refresh;

    if (!refresh) {
      register(null);
      return;
    }

    const run = () => {
      const current = refreshRef.current;
      if (!current) return Promise.resolve();
      return current();
    };

    register(run);
    return () => register(null);
  }, [refresh, register]);
};
