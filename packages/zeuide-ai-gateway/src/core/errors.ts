/** Error types used across the gateway. All extend GatewayError. */

export class GatewayError extends Error {
  override readonly cause?: unknown;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'GatewayError';
    this.cause = options?.cause;
  }
}

/** A provider returned a non-2xx HTTP status. Never carries secret headers. */
export class ProviderHttpError extends GatewayError {
  readonly status: number;
  readonly providerId: string;
  readonly body?: string;
  constructor(providerId: string, status: number, body?: string) {
    // Include a short, sanitized excerpt of the provider's error body so users
    // can see e.g. "Authentication required" instead of a bare status code.
    // Never log request headers here — those may carry API keys.
    const excerpt = body?.replace(/\s+/g, ' ').trim().slice(0, 200);
    super(`provider "${providerId}" responded with HTTP ${status}${excerpt ? `: ${excerpt}` : ''}`);
    this.name = 'ProviderHttpError';
    this.providerId = providerId;
    this.status = status;
    this.body = body;
  }
}

/** A request exceeded its configured timeout. */
export class TimeoutError extends GatewayError {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`request timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The caller aborted via AbortSignal. */
export class CancelledError extends GatewayError {
  constructor(reason?: unknown) {
    super('request was cancelled', { cause: reason });
    this.name = 'CancelledError';
  }
}

/** Raised when no configured provider could serve a request. */
export class NoProviderError extends GatewayError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'NoProviderError';
  }
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof CancelledError) return true;
  if (typeof err === 'object' && err !== null) {
    const name = (err as { name?: unknown }).name;
    if (name === 'AbortError') return true;
  }
  return false;
}
