'use client';

import type { FinanceContextType } from '@/types/finance-context';
import { sharedRead, trackWrite } from '@/lib/api/data-version';
import {
  NETWORK_ERROR_MESSAGE,
  isBrowserNetworkError,
} from '@/lib/user-facing-error';

type ApiErrorDetail = {
  message?: string;
} | string;

type ApiErrorResponse = {
  error?: string;
  details?: ApiErrorDetail[];
  code?: string;
  /** Request field the error belongs to, when the route can pin it to one. */
  field?: string;
  index?: number | null;
  hint?: string;
  parse_warnings?: string[];
};

export type ClientApiError = Error & {
  status?: number;
  details?: ApiErrorDetail[];
  code?: string;
  field?: string;
  index?: number | null;
  hint?: string;
  parse_warnings?: string[];
};

/**
 * Builds URLSearchParams for owner context (ownerType, ownerId).
 * Returns empty params if context is missing or invalid (e.g. id 0 before sync).
 * When empty params are sent, the API uses the session user.
 */
export function buildOwnerQuery(
  context?: FinanceContextType,
): URLSearchParams {
  if (!context || (context.type === 'user' && context.id === 0)) {
    return new URLSearchParams();
  }
  return new URLSearchParams({
    ownerType: context.type,
    ownerId: String(context.id),
  });
}

export const getFinanceOwnerKey = (
  context: Pick<FinanceContextType, 'type' | 'id'>,
): string => `${context.type}-${context.id}`;

/**
 * True when the client already switched house/user but the server page
 * still has the previous owner (search-param navigation in flight).
 */
export const isOwnerContextPending = (
  context: Pick<FinanceContextType, 'type' | 'id'>,
  serverOwnerKey: string,
): boolean =>
  context.id > 0 && getFinanceOwnerKey(context) !== serverOwnerKey;

/**
 * Panel financiero guard: also pending when the URL named no owner, because
 * the server then rendered the personal default and FinanceProviderSync is
 * about to replace the URL with the persisted owner (often a house). Once the
 * client has synced and its owner is the one the server rendered, the page is
 * already right: the sync only rewrites the URL, with no second server render,
 * so waiting for `ownerInUrl` would hold the skeleton forever.
 */
export const isPanelOwnerPending = (
  context: Pick<FinanceContextType, 'type' | 'id'>,
  serverOwnerKey: string,
  ownerInUrl: boolean,
): boolean =>
  (!ownerInUrl && context.id <= 0) ||
  isOwnerContextPending(context, serverOwnerKey);

/**
 * Inverse of `buildOwnerQuery` for `?ownerType=&ownerId=` (or without `?`).
 * Returns undefined when the query is empty or invalid.
 */
export function parseOwnerQuery(
  ownerQuery: string | null | undefined,
): FinanceContextType | undefined {
  if (!ownerQuery) return undefined;
  const raw = ownerQuery.startsWith('?') ? ownerQuery.slice(1) : ownerQuery;
  if (!raw) return undefined;
  const params = new URLSearchParams(raw);
  const ownerType = params.get('ownerType');
  const ownerId = Number(params.get('ownerId'));
  if (
    (ownerType === 'user' || ownerType === 'house') &&
    Number.isFinite(ownerId) &&
    ownerId > 0
  ) {
    return { type: ownerType, id: ownerId };
  }
  return undefined;
}

export function getClientApiBaseUrl(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  return window.location.origin;
}

export async function clientFetchFromApi<T>(
  endpoint: string,
  options?: RequestInit,
  context?: FinanceContextType,
): Promise<T> {
  const request = async (): Promise<T> =>
    (await requestFromApi(endpoint, options, context)).json();
  const isRead = !options?.method || options.method.toUpperCase() === 'GET';
  return isRead ? request() : trackWrite(request);
}

/**
 * GET for the screens people go back to. With `reuse` it may answer from
 * memory for up to 30 s (see `data-version.ts`); without it always asks the
 * server. Use `reuse` only when a screen opens, never for a refresh.
 */
export async function clientReadFromApi<T>(
  endpoint: string,
  context: FinanceContextType | undefined,
  { reuse }: { reuse: boolean },
): Promise<T> {
  const body = await sharedRead(
    `${endpoint}|${buildOwnerQuery(context)}`,
    async () => (await requestFromApi(endpoint, undefined, context)).text(),
    reuse,
  );
  return JSON.parse(body) as T;
}

async function requestFromApi(
  endpoint: string,
  options?: RequestInit,
  context?: FinanceContextType,
): Promise<Response> {
  let url = endpoint;
  const ownerParams = buildOwnerQuery(context);
  if (ownerParams.toString()) {
    const separator = endpoint.includes('?') ? '&' : '?';
    url = `${endpoint}${separator}${ownerParams.toString()}`;
  }

  const baseUrl = getClientApiBaseUrl();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${url}`, {
      ...options,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });
  } catch (error) {
    if (isBrowserNetworkError(error)) {
      throw new Error(NETWORK_ERROR_MESSAGE);
    }
    throw error;
  }

  if (!res.ok) {
    let failureReason = `No se pudo completar la solicitud (${endpoint})`;
    let errorDetails: ApiErrorDetail[] | undefined;
    let apiCode: string | undefined;
    let apiField: string | undefined;
    let apiIndex: number | null | undefined;
    try {
      const error = (await res.json()) as ApiErrorResponse;
      if (typeof error.code === 'string') {
        apiCode = error.code;
      }
      if (typeof error.field === 'string') {
        apiField = error.field;
        apiIndex = typeof error.index === 'number' ? error.index : null;
      }
      if (error.error) {
        failureReason = isBrowserNetworkError(new Error(error.error))
          ? NETWORK_ERROR_MESSAGE
          : error.error;
      }
      if (error.details && Array.isArray(error.details)) {
        errorDetails = error.details;
        if (errorDetails && errorDetails.length > 0) {
          failureReason = error.details
            .map((detail) =>
              typeof detail === 'string'
                ? detail
                : (detail.message ?? 'Error en los datos enviados'),
            )
            .join(', ');
        }
      }
    } catch {
      // If JSON parsing fails, use default message
    }
    const error = new Error(failureReason) as ClientApiError;
    error.status = res.status;
    error.details = errorDetails;
    error.code = apiCode;
    if (apiField) {
      error.field = apiField;
      error.index = apiIndex;
    }
    throw error;
  }

  return res;
}

/**
 * POST multipart (e.g. file upload). Do not set Content-Type — the browser sets the boundary.
 */
export function clientFetchMultipartJson<T>(
  endpoint: string,
  formData: FormData,
  context?: FinanceContextType,
): Promise<T> {
  return trackWrite(() => sendMultipart<T>(endpoint, formData, context));
}

async function sendMultipart<T>(
  endpoint: string,
  formData: FormData,
  context?: FinanceContextType,
): Promise<T> {
  let url = endpoint;
  const ownerParams = buildOwnerQuery(context);
  if (ownerParams.toString()) {
    const separator = endpoint.includes('?') ? '&' : '?';
    url = `${endpoint}${separator}${ownerParams.toString()}`;
  }

  const baseUrl = getClientApiBaseUrl();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${url}`, {
      method: 'POST',
      body: formData,
      credentials: 'include',
    });
  } catch (error) {
    if (isBrowserNetworkError(error)) {
      throw new Error(NETWORK_ERROR_MESSAGE);
    }
    throw error;
  }

  if (!res.ok) {
    let failureReason = `No se pudo completar la solicitud (${endpoint})`;
    if (res.status === 413) {
      failureReason =
        'El archivo supera el límite de tamaño del servidor o del proxy (p. ej. nginx, Vercel). Prueba en local, sube un CSV más pequeño o aumenta client_max_body_size / el límite de tu proveedor.';
    }
    let errorDetails: ApiErrorDetail[] | undefined;
    let hint: string | undefined;
    let parseWarnings: string[] | undefined;
    try {
      const error = (await res.json()) as ApiErrorResponse;
      if (error.error) {
        failureReason = isBrowserNetworkError(new Error(error.error))
          ? NETWORK_ERROR_MESSAGE
          : error.error;
      }
      if (typeof error.hint === 'string' && error.hint.trim()) {
        hint = error.hint.trim();
      }
      if (Array.isArray(error.parse_warnings) && error.parse_warnings.length > 0) {
        parseWarnings = error.parse_warnings;
      }
      if (error.details && Array.isArray(error.details)) {
        errorDetails = error.details;
        if (errorDetails && errorDetails.length > 0) {
          failureReason = error.details
            .map((detail) =>
              typeof detail === 'string'
                ? detail
                : (detail.message ?? 'Error en los datos enviados'),
            )
            .join(', ');
        }
      }
    } catch {
      // keep default message (incl. 413 hint when JSON body is empty)
    }
    const error = new Error(failureReason) as ClientApiError;
    error.status = res.status;
    error.details = errorDetails;
    if (hint) error.hint = hint;
    if (parseWarnings) error.parse_warnings = parseWarnings;
    throw error;
  }

  return res.json();
}
