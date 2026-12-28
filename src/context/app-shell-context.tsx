'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useSession } from 'next-auth/react';
import type { CreatedHouse } from '@/components/create-house-dialog';
import { clientFetchFromApi } from '@/lib/api/client-fetch';

type AppShellValue = {
  /** Phone sheet "Más". */
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
  /** Every house of the user. */
  houses: readonly CreatedHouse[];
  addHouse: (house: CreatedHouse) => void;
  createHouseOpen: boolean;
  setCreateHouseOpen: (open: boolean) => void;
};

const AppShellContext = createContext<AppShellValue | null>(null);

export const useAppShell = (): AppShellValue => {
  const value = useContext(AppShellContext);
  if (!value) throw new Error('useAppShell must be used within AppShellProvider');
  return value;
};

/** State shared by the header, the dock, the rail and Más. */
export const AppShellProvider = ({ children }: { children: ReactNode }) => {
  const { data: session } = useSession();
  const [moreOpen, setMoreOpen] = useState(false);
  const [createHouseOpen, setCreateHouseOpen] = useState(false);
  const [loadedHouses, setLoadedHouses] = useState<CreatedHouse[] | null>(null);
  // The session keeps the houses of the last login: only a first value.
  const sessionHouses = session?.user?.houses;
  const houses = useMemo(
    () => loadedHouses ?? sessionHouses ?? [],
    [loadedHouses, sessionHouses],
  );

  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    let current = true;
    clientFetchFromApi<CreatedHouse[]>('/api/houses')
      .then((list) => {
        if (current) setLoadedHouses(list);
      })
      .catch(() => {
        // Keep the houses of the session.
      });
    return () => {
      current = false;
    };
  }, [userId]);

  const addHouse = useCallback(
    (house: CreatedHouse) => {
      setLoadedHouses((prev) => [
        ...(prev ?? sessionHouses ?? []).filter((item) => item.id !== house.id),
        house,
      ]);
    },
    [sessionHouses],
  );

  const value = useMemo(
    () => ({
      moreOpen,
      setMoreOpen,
      houses,
      addHouse,
      createHouseOpen,
      setCreateHouseOpen,
    }),
    [moreOpen, houses, addHouse, createHouseOpen],
  );

  return <AppShellContext.Provider value={value}>{children}</AppShellContext.Provider>;
};
