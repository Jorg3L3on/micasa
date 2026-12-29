'use client';

import { getAuraBloomImage } from '@/lib/ui/aura-palette';

type AuraRowBloomProps = {
  color: string;
  /** Settled rows (pagado) get a softer wash so open items stand out. */
  subdued?: boolean;
};

/** Status corner bloom for list rows; needs an `isolate` parent so it stays behind content. */
export const AuraRowBloom = ({ color, subdued = false }: AuraRowBloomProps) => (
  <span
    aria-hidden
    className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit]"
    style={{ backgroundImage: getAuraBloomImage(color, subdued ? 0.45 : 1) }}
  />
);
