export interface ResilienceOptions {
  timeoutMs?: number;
  retries?: number;
  baseDelayMs?: number;
  failureThreshold?: number;
  resetTimeoutMs?: number;
  isRetryable?: (err: unknown) => boolean;
}

interface BreakerState {
  failures: number;
  openUntil: number;
}

const breakers = new Map<string, BreakerState>();

export class CircuitOpenError extends Error {
  constructor(name: string) {
    super(`Circuit breaker open for ${name}`);
    this.name = "CircuitOpenError";
  }
}

export function resetCircuitBreaker(name: string): void {
  breakers.delete(name);
}

export function getCircuitBreakerSnapshot(): Record<string, { state: "closed" | "open"; failures: number; openUntil: number }> {
  const now = Date.now();
  const out: Record<string, { state: "closed" | "open"; failures: number; openUntil: number }> = {};
  for (const [name, s] of breakers.entries()) {
    out[name] = {
      state: s.openUntil > now ? "open" : "closed",
      failures: s.failures,
      openUntil: s.openUntil,
    };
  }
  return out;
}

/**
 * Wraps an external call with a timeout, exponential backoff retries,
 * and a per-service circuit breaker.
 */
export async function withResilience<T>(
  name: string,
  fn: (signal: AbortSignal) => Promise<T>,
  opts: ResilienceOptions = {}
): Promise<T> {
  const {
    timeoutMs = 5000,
    retries = 2,
    baseDelayMs = 200,
    failureThreshold = 3,
    resetTimeoutMs = 30_000,
    isRetryable = () => true,
  } = opts;

  const state = breakers.get(name) ?? { failures: 0, openUntil: 0 };
  if (state.openUntil > Date.now()) {
    throw new CircuitOpenError(name);
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const result = await fn(ctrl.signal);
      breakers.set(name, { failures: 0, openUntil: 0 });
      return result;
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt >= retries) break;
      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delay));
    } finally {
      clearTimeout(timer);
    }
  }

  const failures = state.failures + 1;
  breakers.set(name, {
    failures,
    openUntil: failures >= failureThreshold ? Date.now() + resetTimeoutMs : 0,
  });
  throw lastErr;
}
