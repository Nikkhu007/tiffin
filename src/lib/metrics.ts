import { log } from "./logger";

const MAX_SAMPLES = 1000;
const samples: number[] = [];
let totalRequests = 0;
let totalErrors = 0;

const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS) || 500;

export function recordLatency(durationMs: number, isError = false, meta?: Record<string, unknown>) {
  totalRequests += 1;
  if (isError) totalErrors += 1;
  samples.push(durationMs);
  if (samples.length > MAX_SAMPLES) samples.shift();

  if (durationMs >= SLOW_REQUEST_MS) {
    log("warn", "slow_request", { durationMs, thresholdMs: SLOW_REQUEST_MS, ...meta });
  }
}

export function getLatencySnapshot() {
  const sorted = [...samples].sort((a, b) => a - b);
  const pct = (p: number) => {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.round((p / 100) * (sorted.length - 1)));
    return Math.round(sorted[idx] * 100) / 100;
  };
  return {
    requestsTotal: totalRequests,
    errorsTotal: totalErrors,
    windowSize: sorted.length,
    latencyMs: {
      p50: pct(50),
      p95: pct(95),
      p99: pct(99),
    },
    slowRequestThresholdMs: SLOW_REQUEST_MS,
  };
}
