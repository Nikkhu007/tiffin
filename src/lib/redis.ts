import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import { log } from "./logger";

let _redis: Redis | null = null;
const _limiters = new Map<string, Ratelimit>();
const _memBuckets = new Map<string, { count: number; resetAt: number }>();

const MAX_MEM_BUCKETS = 5000;
const REDIS_OP_TIMEOUT_MS = 2500;

function withTimeout<T>(promise: Promise<T>, ms = REDIS_OP_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("redis_timeout")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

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
    return (await withTimeout(redis.get<T>(key))) ?? null;
  } catch (err) {
    log("warn", "redis_get_failed", { key, error: String(err) });
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await withTimeout(redis.set(key, value, { ex: ttlSeconds }));
  } catch (err) {
    log("warn", "redis_set_failed", { key, error: String(err) });
  }
}

export async function invalidateCache(keys: string[]): Promise<void> {
  const redis = getRedis();
  if (!redis || keys.length === 0) return;
  try {
    await withTimeout(redis.del(...keys));
  } catch (err) {
    log("warn", "redis_del_failed", { keys, error: String(err) });
  }
}

/**
 * O(1) namespace version counter for free-tier-friendly cache invalidation.
 * Uses a single GET on read and a single INCR on write instead of multi-round SCAN loops.
 */
export async function getCacheVersion(namespace: string): Promise<string> {
  const redis = getRedis();
  if (!redis) return "0";
  try {
    const val = await withTimeout(redis.get<number | string>(`tiffin:ver:${namespace}`));
    return val == null ? "0" : String(val);
  } catch {
    return "0";
  }
}

export async function bumpCacheVersion(namespace: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await withTimeout(redis.incr(`tiffin:ver:${namespace}`));
  } catch (err) {
    log("warn", "redis_ver_bump_failed", { namespace, error: String(err) });
  }
}

export async function invalidatePrefix(prefix: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    let cursor = 0;
    let rounds = 0;
    do {
      const [nextCursor, keys] = await withTimeout(
        redis.scan(cursor, { match: `${prefix}*`, count: 100 })
      );
      if (keys.length > 0) await withTimeout(redis.del(...keys));
      cursor = Number(nextCursor);
      rounds += 1;
    } while (cursor !== 0 && rounds < 20);
  } catch (err) {
    log("warn", "redis_scan_del_failed", { prefix, error: String(err) });
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

function windowToMs(window: `${number} s` | `${number} m`): number {
  const [n, unit] = window.split(" ");
  const count = Number(n) || 1;
  return unit === "m" ? count * 60_000 : count * 1000;
}

function memoryRateLimit(
  bucketKey: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  if (_memBuckets.size > MAX_MEM_BUCKETS) {
    _memBuckets.clear();
  }
  const existing = _memBuckets.get(bucketKey);
  if (!existing || existing.resetAt <= now) {
    const resetAt = now + windowMs;
    _memBuckets.set(bucketKey, { count: 1, resetAt });
    return { allowed: true, remaining: Math.max(0, limit - 1), resetAt };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
  };
}

/**
 * Sliding-window rate limiter backed by Upstash Redis.
 * Caches Ratelimit instances and falls back to bounded in-memory limiting
 * if Redis is unconfigured, timed out, or hits free-tier quota — so endpoints never crash.
 */
export async function checkRateLimit(
  bucket: string,
  identifier: string,
  limit = 30,
  window: `${number} s` | `${number} m` = "1 m"
): Promise<RateLimitResult> {
  const windowMs = windowToMs(window);
  const redis = getRedis();
  if (!redis) {
    return memoryRateLimit(`${bucket}:${identifier}`, limit, windowMs);
  }

  const limiterKey = `${bucket}:${limit}:${window}`;
  let limiter = _limiters.get(limiterKey);
  if (!limiter) {
    limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(limit, window),
      prefix: `tiffin:rl:${bucket}`,
    });
    _limiters.set(limiterKey, limiter);
  }

  try {
    const res = await withTimeout(limiter.limit(identifier));
    return { allowed: res.success, remaining: res.remaining, resetAt: res.reset };
  } catch (err) {
    log("warn", "ratelimit_redis_fallback", { bucket, error: String(err) });
    return memoryRateLimit(`${bucket}:${identifier}`, limit, windowMs);
  }
}

export async function pingRedis(): Promise<"ok" | "unconfigured" | "error"> {
  const redis = getRedis();
  if (!redis) return "unconfigured";
  try {
    const res = await withTimeout(redis.ping());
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

export function resetMemoryRateLimits(): void {
  _memBuckets.clear();
}
