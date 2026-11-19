/**
 * Minimal HTTP helpers for provider adapters. Uses the global `fetch` (Node >=18
 * / 20 / 24 all ship it). A custom `fetch` can be injected for testing or to
 * route through a proxy.
 */
import { ProviderHttpError } from '../core/errors.js';

export type FetchLike = typeof fetch;

/** A secret, provided directly or resolved lazily (e.g. from a SecretStore). */
export type KeyProvider =
  | string
  | undefined
  | (() => string | undefined | Promise<string | undefined>);

export async function resolveKey(key: KeyProvider): Promise<string | undefined> {
  if (typeof key === 'function') return key();
  return key;
}

export interface HttpContext {
  fetch: FetchLike;
  providerId: string;
}

/** Perform a JSON POST and return the parsed body. Throws ProviderHttpError on
 * non-2xx. Note: we read a bounded slice of the error body for diagnostics and
 * never include request headers (which may carry keys). */
export async function postJSON<T>(
  ctx: HttpContext,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await ctx.fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    throw new ProviderHttpError(ctx.providerId, res.status, await safeText(res));
  }
  return (await res.json()) as T;
}

export async function getJSON<T>(
  ctx: HttpContext,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const res = await ctx.fetch(url, { method: 'GET', headers, signal });
  if (!res.ok) {
    throw new ProviderHttpError(ctx.providerId, res.status, await safeText(res));
  }
  return (await res.json()) as T;
}

/** POST expecting a streamed body; returns the Response so the caller can parse
 * the body with the appropriate stream parser. */
export async function postStream(
  ctx: HttpContext,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  const res = await ctx.fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    throw new ProviderHttpError(ctx.providerId, res.status, await safeText(res));
  }
  if (!res.body) {
    throw new ProviderHttpError(ctx.providerId, res.status, 'empty response body');
  }
  return res;
}

async function safeText(res: Response): Promise<string | undefined> {
  try {
    const t = await res.text();
    return t.length > 2000 ? t.slice(0, 2000) + '…' : t;
  } catch {
    return undefined;
  }
}

export function bearer(key?: string): Record<string, string> {
  return key ? { authorization: `Bearer ${key}` } : {};
}
