import { todayCalendarDate } from '@/lib/calendar-dates';

/**
 * Decides when financial data already in the browser may be shown again.
 * Data itself stays in memory only; the cookie below holds a random id.
 *
 * 1. Data version: a new id before and after every write, and on sign-in and
 *    sign-out. Data read under another id is never reused. It is a cookie so
 *    the server can echo the id a page was requested with (a page requested
 *    before a write and received after it is caught), and so tabs share it.
 * 2. Age: 30 s, same civil day in Mexico City, and read after the last moment
 *    the user came back to the tab, reconnected or asked for fresh data.
 */
export const DATA_VERSION_COOKIE = 'micasa_data_version';

export const CLIENT_READ_TTL_MS = 30_000;

/** A write that failed without an answer may still be saved this much later. */
const UNANSWERED_WRITE_MS = 60_000;

const VERSION_PATTERN = new RegExp(`(?:^|; )${DATA_VERSION_COOKIE}=([^;]*)`);

export const getDataVersion = (): string =>
  typeof document === 'undefined'
    ? ''
    : (VERSION_PATTERN.exec(document.cookie)?.[1] ?? '');

/** Data version the open screen shows; null when it is known to be old. */
let screenVersion: string | null = null;

export const markScreenCurrent = (): void => {
  screenVersion = getDataVersion();
};

/** The open screen may not show the last write of this tab. */
export const markScreenOutdated = (): void => {
  screenVersion = null;
};

/** False after a write in another tab. */
export const isScreenCurrent = (): boolean => screenVersion === getDataVersion();

/** After this nothing read earlier, in any tab, is reused. */
export const bumpDataVersion = (): void => {
  if (typeof document === 'undefined') return;
  // Screens refresh themselves after their own saves, so this tab's writes do
  // not make its screen old. One from another tab before this still does.
  const wasCurrent = isScreenCurrent();
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${DATA_VERSION_COOKIE}=${id}; Path=/; SameSite=Lax${secure}`;
  if (wasCurrent) markScreenCurrent();
};

let reusableSince = 0;

/** Someone else may have changed the data: read it again before trusting it. */
export const expireClientData = (at: number = Date.now()): void => {
  reusableSince = Math.max(reusableSince, at);
};

export const isReusable = (readAt: number, now: number = Date.now()): boolean =>
  readAt >= reusableSince &&
  readAt <= now &&
  now - readAt < CLIENT_READ_TTL_MS &&
  todayCalendarDate(new Date(readAt)) === todayCalendarDate(new Date(now));

const wasAnswered = (error: unknown): boolean => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status < 500;
};

/** Runs a request that may change data. Every write in the browser goes through here. */
export const trackWrite = async <T,>(write: () => Promise<T>): Promise<T> => {
  bumpDataVersion();
  try {
    return await write();
  } catch (error) {
    if (!wasAnswered(error)) {
      expireClientData(Date.now() + UNANSWERED_WRITE_MS);
      markScreenOutdated();
    }
    throw error;
  } finally {
    bumpDataVersion();
  }
};

type Read = { version: string; at: number; body: Promise<string> };
const reads = new Map<string, Read>();

/**
 * Loads a response body, or reuses the one another caller loaded (or is
 * loading) for the same key. Bodies are text, so callers cannot change each
 * other's data. A read overtaken by a write is asked again.
 */
export const sharedRead = async (
  key: string,
  load: () => Promise<string>,
  reuse: boolean,
): Promise<string> => {
  for (let attempt = 1; ; attempt += 1) {
    const version = getDataVersion();
    const hit = reuse ? reads.get(key) : undefined;
    let read = hit && hit.version === version && isReusable(hit.at) ? hit : null;
    if (!read) {
      for (const [oldKey, old] of reads) {
        if (old.version !== version || !isReusable(old.at)) reads.delete(oldKey);
      }
      const fresh: Read = { version, at: Date.now(), body: load() };
      reads.set(key, fresh);
      fresh.body.catch(() => {
        if (reads.get(key) === fresh) reads.delete(key);
      });
      read = fresh;
    }
    const body = await read.body;
    if (attempt === 3 || getDataVersion() === version) return body;
  }
};

const firstSeen = new WeakMap<object, number>();

/**
 * When a server payload first reached the browser. The router hands back the
 * same objects on Back and on quick revisits, so this is their real age.
 */
export const payloadSeenAt = (payload: object): number => {
  const seen = firstSeen.get(payload) ?? Date.now();
  firstSeen.set(payload, seen);
  return seen;
};
