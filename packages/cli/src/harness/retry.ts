// When to send a refused request again: rate limits, overloads and server
// errors, as the providers' own SDKs do.

export const MAX_RETRIES = 3;

/** A server that asks for more than this is not waited for. */
const MAX_WAIT_MS = 60_000;

function askedWait(headers: Headers): number | null {
  const ms = Number(headers.get('retry-after-ms') ?? NaN);
  if (ms >= 0) return ms;
  const after = headers.get('retry-after');
  if (!after) return null;
  const wait = Number.isNaN(Number(after)) ? Date.parse(after) - Date.now() : Number(after) * 1000;
  return Number.isNaN(wait) ? null : Math.max(0, wait);
}

/** Milliseconds before the next attempt (`done` = retries already made), or
 *  null when the refusal is final. */
export function retryDelay(response: Response, error: string, done: number): number | null {
  const should = response.headers.get('x-should-retry');
  const { status } = response;
  const temporary = status === 408 || status === 409 || status === 429 || status >= 500;
  if (done >= MAX_RETRIES || should === 'false') return null;
  // An account out of credit answers 429 too.
  if (should !== 'true' && (!temporary || error.includes('insufficient_quota'))) return null;
  const asked = askedWait(response.headers);
  if (asked !== null) return asked <= MAX_WAIT_MS ? asked : null;
  return 1000 * 2 ** done * (0.75 + Math.random() / 4);
}

/** Resolves after `ms`, or at once when the run is stopped. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener('abort', end, { once: true });
  });
}
