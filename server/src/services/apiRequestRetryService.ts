/**
 * Retries only transient failures of a single OpenAI API request.
 * This is deliberately separate from retryTranslationOutput(), which
 * retries successful requests containing invalid translation content.
 */

interface RetryableErrorShape {
  status?: unknown;
  code?: unknown;
  name?: unknown;
  error?: unknown;
  cause?: unknown;
  headers?: unknown;
}

export interface ApiRetryInfo {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  status?: number;
  code?: string;
}

export interface ApiRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Override in tests to avoid real delays. */
  sleep?: (milliseconds: number) => Promise<void>;
  onRetry?: (info: ApiRetryInfo) => void;
}

const TRANSIENT_STATUS = new Set([408, 409, 425, 429]);
const TRANSIENT_NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const PERMANENT_API_CODES = new Set([
  "insufficient_quota",
  "billing_hard_limit_reached",
  "invalid_api_key",
  "invalid_request_error",
  "context_length_exceeded",
]);

function object(value: unknown): RetryableErrorShape | undefined {
  return value !== null && typeof value === "object"
    ? (value as RetryableErrorShape)
    : undefined;
}

function getCode(error: unknown): string | undefined {
  const value = object(error);
  if (!value) return undefined;
  if (typeof value.code === "string") return value.code;
  const nested = object(value.error);
  return typeof nested?.code === "string" ? nested.code : undefined;
}

function findCode(error: unknown): string | undefined {
  const direct = getCode(error);
  return direct ?? getCode(object(error)?.cause);
}

export function getApiErrorStatus(error: unknown): number | undefined {
  const status = object(error)?.status;
  return typeof status === "number" && Number.isInteger(status)
    ? status
    : undefined;
}

function getHeader(error: unknown, headerName: string): string | undefined {
  const headers = object(error)?.headers;
  if (!headers || typeof headers !== "object") return undefined;

  if ("get" in headers && typeof headers.get === "function") {
    const value = headers.get(headerName);
    return typeof value === "string" ? value : undefined;
  }

  const entries = Object.entries(headers);
  const matched = entries.find(
    ([name]) => name.toLowerCase() === headerName.toLowerCase()
  );
  return typeof matched?.[1] === "string" ? matched[1] : undefined;
}

/** Never retry bad credentials, quota exhaustion, invalid requests or aborts. */
export function isRetryableApiError(error: unknown): boolean {
  const value = object(error);
  if (!value) return false;

  const name = typeof value.name === "string" ? value.name : "";
  if (name === "AbortError" || name === "APIUserAbortError") return false;

  const code = findCode(error);
  if (code === "ABORT_ERR") return false;
  if (code && PERMANENT_API_CODES.has(code.toLowerCase())) return false;

  if (getHeader(error, "x-should-retry") === "false") return false;

  const status = getApiErrorStatus(error);
  if (status !== undefined) {
    return TRANSIENT_STATUS.has(status) || (status >= 500 && status <= 599);
  }

  if (name === "APIConnectionError" || name === "APIConnectionTimeoutError") {
    return true;
  }

  return code !== undefined && TRANSIENT_NETWORK_CODES.has(code.toUpperCase());
}

function retryAfterDelayMs(error: unknown): number | undefined {
  const milliseconds = getHeader(error, "retry-after-ms");
  if (milliseconds !== undefined) {
    const parsed = Number(milliseconds);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }

  const secondsOrDate = getHeader(error, "retry-after");
  if (secondsOrDate === undefined) return undefined;

  const seconds = Number(secondsOrDate);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const timestamp = Date.parse(secondsOrDate);
  if (Number.isFinite(timestamp)) return Math.max(0, timestamp - Date.now());

  return undefined;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function retryTransientApiRequest<T>(
  request: () => Promise<T>,
  options: ApiRetryOptions = {}
): Promise<T> {
  const {
    maxAttempts = 3,
    baseDelayMs = 1000,
    maxDelayMs = 60_000,
    sleep = defaultSleep,
    onRetry,
  } = options;

  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    throw new Error("maxAttempts must be an integer between 1 and 10");
  }
  if (!Number.isSafeInteger(baseDelayMs) || baseDelayMs < 0) {
    throw new Error("baseDelayMs must be a non-negative integer");
  }
  if (!Number.isSafeInteger(maxDelayMs) || maxDelayMs < 0) {
    throw new Error("maxDelayMs must be a non-negative integer");
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (attempt === maxAttempts || !isRetryableApiError(error)) {
        throw error;
      }

      const suggestedDelay = retryAfterDelayMs(error);
      const backoffDelay = baseDelayMs * 2 ** (attempt - 1);
      const delayMs = Math.round(
        Math.min(suggestedDelay ?? backoffDelay, maxDelayMs)
      );

      onRetry?.({
        attempt,
        maxAttempts,
        delayMs,
        status: getApiErrorStatus(error),
        code: findCode(error),
      });
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  // The loop always returns or throws. This is only a defensive guard.
  throw new Error("Unexpected API retry loop completion");
}
