import { afterAll } from 'vitest';

// Kept from before any test can install fake timers.
const realSetTimeout = globalThis.setTimeout;

/**
 * A closed Radix dialog gives the focus back in a `setTimeout(0)`. When the file ends
 * right after closing one, that timer can run once jsdom is gone, and the whole run
 * fails with every test passing. Wait for it before the file ends.
 */
afterAll(async () => {
  if (typeof window === 'undefined') return;
  await new Promise((resolve) => realSetTimeout(resolve, 0));
});
