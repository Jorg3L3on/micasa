'use client';

import { useCallback, useEffect, useState } from 'react';

/** Returns a function that brings a field into view and puts the cursor in it, once it renders. */
export const useFocusField = () => {
  // `n` changes on every request, so asking for the same field focuses it again.
  const [request, setRequest] = useState<{ id: string; n: number } | null>(null);

  useEffect(() => {
    if (!request) return;
    const field = document.getElementById(request.id);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    field?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    field?.focus({ preventScroll: true });
  }, [request]);

  return useCallback(
    (id: string) => setRequest((prev) => ({ id, n: (prev?.n ?? 0) + 1 })),
    [],
  );
};
