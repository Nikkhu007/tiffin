type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogMeta {
  requestId?: string;
  userId?: string;
  [key: string]: unknown;
}

export function log(level: LogLevel, event: string, meta: LogMeta = {}): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    env: process.env.APP_ENV || process.env.NODE_ENV || "development",
    ...meta,
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

/**
 * Error tracking hook. Sends structured errors to ERROR_TRACKING_DSN when set
 * (e.g. a Sentry/Axiom/BetterStack ingest URL); always emits structured JSON logs.
 */
export async function reportError(
  error: unknown,
  context: LogMeta = {}
): Promise<void> {
  const err = error instanceof Error ? error : new Error(String(error));
  log("error", "unhandled_error", {
    ...context,
    errorName: err.name,
    errorMessage: err.message,
  });

  const dsn = process.env.ERROR_TRACKING_DSN;
  if (!dsn) return;
  try {
    await fetch(dsn, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ts: new Date().toISOString(),
        name: err.name,
        message: err.message,
        stack: err.stack,
        context,
      }),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Error tracking must never crash the request path.
  }
}
