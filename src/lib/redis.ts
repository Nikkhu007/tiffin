import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import { log } from "./logger";

let _redis: Redis | null = null;

export function getRedis(): Redis | null {
  if (_redis) return _redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  _redis = new Redis({ url, token });
  return _redis;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    return (await redis.get<T>(key)) ?? null;
  } catch (err) {
    log("warn", "redis_get_failed", { key, error: String(err) });
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch (err) {
    log("warn", "redis_set_failed", { key, error: String(err) });
  }
}

export async function invalidateCache(keys: string[]): Promise<void> {
  const redis = getRedis();
  if (!redis || keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch (err) {
    log("warn", "redis_del_failed", { keys, error: String(err) });
  }
}

export async function invalidatePrefix(prefix: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    let cursor = 0;
    do {
      const [nextCursor, keys] = await redis.scan(cursor, { match: `${prefix}*`, count: 100 });
      if (keys.length > 0) await redis.del(...keys);
      cursor = Number(nextCursor);
    } while (cursor !== 0);
  } catch (err) {
    log("warn", "redis_scan_del_failed", { prefix, error: String(err) });
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export async function checkRateLimit(
  bucket: string,
  identifier: string,
  limit = 30,
  window: `${number} s` | `${number} m` = "1 m"
): Promise<RateLimitResult> {
  const redis = getRedis();
  if (!redis) {
    return { allowed: true, remaining: limit, resetAt: Date.now() + 60_000 };
  }
  const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(limit, window),
    prefix: `tiffin:rl:${bucket}`,
  });
  const res = await limiter.limit(identifier);
  return { allowed: res.success, remaining: res.remaining, resetAt: res.reset };
}

export async function pingRedis(): Promise<"ok" | "unconfigured" | "error"> {
  const redis = getRedis();
  if (!redis) return "unconfigured";
  try {
    const res = await redis.ping();
    return res === "PONG" ? "ok" : "error";
  } catch {
    return "error";
  }
}

const inFlightLoads = new Map<string, Promise<unknown>>();

/**
 * Cache stampede protection: coalesces concurrent misses for the same key
 * into a single loader call and applies small TTL jitter to avoid aligned expiry.
 */
export async function getOrSetSingleFlight<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>
): Promise<{ value: T; cached: boolean }> {
  const cached = await cacheGet<T>(key);
  if (cached !== null) return { value: cached, cached: true };

  const existing = inFlightLoads.get(key) as Promise<T> | undefined;
  if (existing) {
    return { value: await existing, cached: true };
  }

  const p = loader()
    .then(async (val) => {
      const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(ttlSeconds * 0.1)));
      await cacheSet(key, val, ttlSeconds + jitter);
      return val;
    })
    .finally(() => {
      inFlightLoads.delete(key);
    });

  inFlightLoads.set(key, p);
  return { value: await p, cached: false };
}
