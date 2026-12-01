import axios from 'axios';

export interface SessionRetryOptions {
  signal?: AbortSignal;
  maxAttempts?: number;
  retryDelayMs?: number;
}

/** Returns true for transient connection, timeout, or gateway errors worth retrying on idempotent reads. */
export function isTransientSessionError(cause: unknown): boolean {
  if (axios.isCancel(cause)) return false;
  if (!axios.isAxiosError(cause)) return false;
  if (!cause.response) return true;
  return [408, 502, 503, 504].includes(cause.response.status);
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Retries an idempotent async call on transient network, timeout, or gateway failures. */
export async function withTransientRetry<T>(
  operation: (signal?: AbortSignal) => Promise<T>,
  { signal, maxAttempts = 3, retryDelayMs = 1500 }: SessionRetryOptions = {},
): Promise<T> {
  let attempt = 0;
  while (true) {
    attempt++;
    try {
      return await operation(signal);
    } catch (cause) {
      if (signal?.aborted || attempt >= maxAttempts || !isTransientSessionError(cause)) {
        throw cause;
      }
      await waitWithSignal(retryDelayMs * attempt, signal);
    }
  }
}
